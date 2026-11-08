/**
 * 面板反代（docs/08 §6，可选，config.panel=true 时启用）。
 *
 * 在 dsh 的 webServer 上挂 `/plugins/serai-agenda/app/` 前缀路由，把请求转发到
 * Agenda 服务：剥掉前缀、移除浏览器 cookie、注入 agent bearer token。响应体
 * 流式管道传回（SSE 可用）。`/api/auth/*` 与 `/api/agent/*` 一律 403。
 *
 * webServer / connection 在 headless profile 下不存在，且可能晚于本插件绑定
 * （Loader 并发激活）：注册走惰性路径，绑不上就保持纯工具插件，不阻塞启动。
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Context } from '@deepseek-ai/cordis';
import type { HostConnectionService } from '@deepseek-ai/dsh-client-connection';
import type { AgendaClient } from './agenda-client.js';

/** WebServer 服务键候选（参照实现同款）。 */
const WEB_SERVER_KEYS = ['webServer', 'httpServer'] as const;

/** 插件用到的 WebServer 路由面（与参照实现 web-routes.ts 相同）。 */
export interface WebRouteHost {
  register(route: {
    kind: 'exact' | 'prefix';
    path: string;
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
  }): () => void;
}

export type BrowserRequestGate = Pick<HostConnectionService, 'requestRejection'>;

/**
 * 复制自参照实现 src/web-routes.ts 的同名函数：裸 WebServer 路由不继承
 * Connection 的鉴权围栏，这里补上（非本机浏览器请求直接拒绝）。
 */
export function authenticatedWebRoutes(
  server: WebRouteHost,
  connection: () => BrowserRequestGate | undefined,
): WebRouteHost {
  return {
    register(route) {
      return server.register({
        ...route,
        async handler(req, res) {
          const gate = connection();
          const rejection = gate === undefined ? 503 : gate.requestRejection(req);
          if (rejection !== undefined) {
            res.writeHead(rejection, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            });
            res.end(JSON.stringify({
              error: rejection === 503 ? 'authentication unavailable'
                : rejection === 401 ? 'unauthorized' : 'forbidden',
            }));
            return;
          }
          await route.handler(req, res);
        },
      });
    },
  };
}

const PREFIX = '/plugins/serai-agenda/app';

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'POST', 'DELETE', 'PATCH']);

/** `/api/auth/*` 和 `/api/agent/*` 一律拒绝；其余 /api/* 与静态资源放行。 */
function pathAllowed(pathname: string): boolean {
  if (pathname.startsWith('/api/agent')) return false;
  if (pathname === '/api/auth' || pathname.startsWith('/api/auth/')) return false;
  return true;
}

/** 转发时剥掉的逐跳头。 */
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'content-encoding', 'content-length',
]);

async function readBody(req: IncomingMessage, maxBytes = 2_000_000): Promise<Buffer | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) throw new Error('request body too large');
    chunks.push(chunk as Buffer);
  }
  return chunks.length === 0 ? undefined : Buffer.concat(chunks);
}

export function registerPanelProxy(ctx: Context, client: AgendaClient): void {
  let registered = false;

  const registerSurface = (): void => {
    if (registered) return;
    const rawWebServer = (ctx.get(WEB_SERVER_KEYS[0]!) ?? ctx.get(WEB_SERVER_KEYS[1]!)) as
      | WebRouteHost
      | undefined;
    if (rawWebServer === undefined) return;
    const webServer = authenticatedWebRoutes(
      rawWebServer,
      () => ctx.get('connection') as BrowserRequestGate | undefined,
    );
    registered = true;

    ctx.effect(
      () => webServer.register({
        kind: 'prefix',
        path: PREFIX,
        handler: async (req, res) => {
          try {
            const url = new URL(req.url ?? '/', 'http://127.0.0.1');
            const pathname = url.pathname.slice(PREFIX.length) || '/';
            const method = (req.method ?? 'GET').toUpperCase();
            if (!ALLOWED_METHODS.has(method) || !pathAllowed(pathname)) {
              res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
              res.end(JSON.stringify({ error: { code: 'Forbidden', message: '该端点不允许通过面板访问' } }));
              return;
            }
            const target = new URL(client.baseUrl);
            const token = await client.getToken();
            const body = await readBody(req);
            const abort = new AbortController();
            res.on('close', () => abort.abort());
            const upstream = await fetch(
              `${target.origin}${pathname}${url.search}`,
              {
                method,
                headers: {
                  authorization: `Bearer ${token}`,
                  host: target.host,
                  ...(req.headers['content-type'] !== undefined
                    ? { 'content-type': req.headers['content-type'] }
                    : {}),
                  // 浏览器 cookie 一律移除；x-agenda-csrf 对 bearer 不需要
                },
                ...(body !== undefined ? { body: new Uint8Array(body) } : {}),
                signal: abort.signal,
                duplex: 'half',
              } as RequestInit,
            );
            const headers: Record<string, string> = {};
            upstream.headers.forEach((value, key) => {
              if (!HOP_BY_HOP.has(key)) headers[key] = value;
            });
            res.writeHead(upstream.status, headers);
            if (upstream.body !== null) {
              const reader = upstream.body.getReader();
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value !== undefined) res.write(Buffer.from(value));
              }
            }
            res.end();
          } catch (e: unknown) {
            if (!res.headersSent) {
              res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
              res.end(JSON.stringify({
                error: { code: 'Internal', message: `Agenda 服务不可达：${e instanceof Error ? e.message : String(e)}` },
              }));
            } else {
              res.end();
            }
          }
        },
      }),
      'serai-agenda: panel proxy route',
    );
  };

  registerSurface();
  ctx.on('internal/service', (name: string) => {
    if ((WEB_SERVER_KEYS as readonly string[]).includes(name)) registerSurface();
  });
}
