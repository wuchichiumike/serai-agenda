/**
 * proxy.ts 单测：路由注册（惰性 webServer）、鉴权围栏、/api/auth/* 与
 * /api/agent/* 拒绝、静态与 /api 读端点转发（注入 bearer、剥 cookie）。
 * 转发目标用本地 http server 模拟 Agenda 服务。
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Context } from '@deepseek-ai/cordis';
import { AgendaClient } from '../src/agenda-client.js';
import type { Config } from '../src/config.js';
import { registerPanelProxy, type WebRouteHost } from '../src/proxy.js';

/** 假 Agenda 服务：记录收到的请求头。 */
let upstream: Server;
let upstreamUrl = '';
const seen: { url: string; authorization?: string | string[]; cookie?: string | string[]; method?: string }[] = [];

beforeAll(async () => {
  upstream = createServer((req, res) => {
    seen.push({
      url: req.url ?? '',
      ...(req.headers.authorization !== undefined ? { authorization: req.headers.authorization } : {}),
      ...(req.headers.cookie !== undefined ? { cookie: req.headers.cookie } : {}),
      ...(req.method !== undefined ? { method: req.method } : {}),
    });
    if ((req.url ?? '').startsWith('/api/auth/token')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ token: 'sat_proxy', expiresAt: Date.now() + 3600_000, user: { username: 'a', role: 'owner' } }));
      return;
    }
    if ((req.url ?? '').startsWith('/api/days')) {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify([{ date: '2026-11-09', slots: [[9, '晨跑']], hasContent: true }]));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html>ok</html>');
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
});

afterAll(() => {
  upstream.close();
});

type CapturedRoute = {
  kind: string;
  path: string;
  handler: (req: IncomingMessage, res: ServerResponse) => unknown;
};

function makeCtx(connectionRejection?: number) {
  const captured: CapturedRoute[] = [];
  const webServer: WebRouteHost = {
    register(route) {
      captured.push(route as CapturedRoute);
      return () => {};
    },
  };
  const ctx = {
    get: (name: string) => {
      if (name === 'webServer') return webServer;
      if (name === 'connection') return { requestRejection: () => connectionRejection };
      return undefined;
    },
    on: () => () => true,
    effect: (fn: () => () => void) => fn(),
  } as unknown as Context;
  const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-proxy-'));
  const creds = path.join(dir, '.env');
  writeFileSync(creds, `USERNAME=alice\nPASSWORD=pw\nAGENDA_BASE_URL=${upstreamUrl}\n`);
  chmodSync(creds, 0o600);
  const config = {
    baseUrl: upstreamUrl,
    credentialsFile: creds,
    confirmWrites: false,
    requestTimeoutMs: 15000,
    promptOrder: 130,
    panel: false,
  } satisfies Config;
  const client = new AgendaClient(config);
  registerPanelProxy(ctx, client);
  return { captured, client };
}

function fakeRes() {
  const chunks: Buffer[] = [];
  const res = new EventEmitter() as EventEmitter & {
    headersSent: boolean;
    writeHead(status: number, headers?: Record<string, string>): void;
    write(c: Buffer): boolean;
    end(): void;
    status?: number;
    headers?: Record<string, string>;
    body(): string;
  };
  res.headersSent = false;
  res.writeHead = (status, headers) => {
    res.status = status;
    res.headers = headers ?? {};
    res.headersSent = true;
  };
  res.write = (c) => {
    chunks.push(c);
    return true;
  };
  res.end = () => {
    chunks.push();
  };
  res.body = () => Buffer.concat(chunks).toString('utf8');
  return res;
}

const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

describe('registerPanelProxy', () => {
  it('注册 /plugins/serai-agenda/app/ 前缀路由', () => {
    const { captured } = makeCtx();
    expect(captured).toHaveLength(1);
    expect(captured[0]!.kind).toBe('prefix');
    expect(captured[0]!.path).toBe('/plugins/serai-agenda/app');
  });

  it('未过鉴权围栏的请求被拒（401）', async () => {
    const { captured } = makeCtx(401);
    const res = fakeRes();
    await captured[0]!.handler({ url: '/', method: 'GET', headers: {}, on: () => {}, once: () => {} } as never, res as never);
    expect(res.status).toBe(401);
  });

  it('转发 GET /api/days：注入 bearer、无浏览器 cookie', async () => {
    const { captured } = makeCtx();
    const res = fakeRes();
    const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
    req.url = '/plugins/serai-agenda/app/api/days?from=2026-11-09&to=2026-11-09';
    req.method = 'GET';
    req.headers = { cookie: 'sa_session=leak', origin: 'http://127.0.0.1:51022' };
    res.on = res.on.bind(res);
    await captured[0]!.handler(req as never, res as never);
    expect(res.status).toBe(200);
    expect(res.body()).toContain('晨跑');
    const fwd = seen.find((s) => s.url.startsWith('/api/days'));
    expect(fwd?.authorization).toBe('Bearer sat_proxy');
    expect(fwd?.cookie).toBeUndefined();
  });

  it('/api/auth/* 与 /api/agent/* 一律 403', async () => {
    const { captured } = makeCtx();
    for (const url of [
      '/plugins/serai-agenda/app/api/auth/login',
      '/plugins/serai-agenda/app/api/agent/conversations',
    ]) {
      const res = fakeRes();
      const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
      req.url = url;
      req.method = 'POST';
      req.headers = { 'content-type': 'application/json' };
      // async iterator：POST body 直接结束
      (req as never as { [Symbol.asyncIterator]: () => AsyncIterator<Buffer> })[Symbol.asyncIterator] = () => ({
        async next() {
          return { done: true as const, value: undefined as never };
        },
      });
      await captured[0]!.handler(req as never, res as never);
      expect(res.status).toBe(403);
    }
  });

  it('静态资源转发（剥前缀后的路径）', async () => {
    const { captured } = makeCtx();
    const res = fakeRes();
    const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
    req.url = '/plugins/serai-agenda/app/?embed=1';
    req.method = 'GET';
    req.headers = {};
    await captured[0]!.handler(req as never, res as never);
    expect(res.status).toBe(200);
    expect(res.body()).toContain('<html>ok</html>');
    expect(seen.some((s) => s.url === '/?embed=1')).toBe(true);
  });
});

afterAll(() => warnSpy.mockRestore());
