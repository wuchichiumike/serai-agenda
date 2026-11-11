/**
 * 静态资源（docs/04 §4、docs/05 routes/static.ts）。
 * root 为 web/dist；index.html no-cache，assets/*（带 hash 文件名）immutable。
 * 非 /api 路径找不到文件时回退 index.html。web/dist 不存在时跳过（Phase 3 前）。
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { AppCtx } from '../ctx.js';

function webDistRoot(): string {
  return fileURLToPath(new URL('../../../web/dist', import.meta.url));
}

export function registerStaticRoutes(app: FastifyInstance, ctx: AppCtx): void {
  const root = path.resolve(webDistRoot());
  const indexFile = path.join(root, 'index.html');

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || (req.method !== 'GET' && req.method !== 'HEAD')) {
      reply.code(404).send({ error: { code: 'NotFound', message: '接口不存在' } });
      return;
    }
    // [Project-v2] /assets/*（带 hash 的构建产物）缺失时绝不回退 index.html：
    // 部署重启窗口里回退会把 HTML 当 JS/CSS 喂给浏览器/边缘缓存 → 整页 UI 丢失。
    if (req.url.startsWith('/assets/')) {
      reply.code(404).header('cache-control', 'no-store').send({ error: { code: 'NotFound', message: '资源不存在' } });
      return;
    }
    if (!existsSync(indexFile)) {
      reply.code(404).send({ error: { code: 'NotFound', message: 'Not Found' } });
      return;
    }
    reply.header('cache-control', 'no-cache').type('text/html').sendFile('index.html');
  });

  if (!existsSync(indexFile)) {
    ctx.log.warn(`web/dist 不存在（${root}），静态资源路由跳过；先执行 pnpm --filter @serai-agenda/web build`);
    return;
  }

  void app.register(fastifyStatic, {
    root,
    prefix: '/',
    index: ['index.html'],
    wildcard: false,
    // 关掉 send 自带的 Cache-Control（默认 public, max-age=0），
    // 否则会在 setHeaders 之后覆盖下面的 immutable 策略（04 §4）
    cacheControl: false,
    setHeaders(reply, filePath) {
      const rel = path.relative(root, filePath).split(path.sep).join('/');
      if (rel === 'index.html') {
        reply.setHeader('cache-control', 'no-cache');
      } else if (rel.startsWith('assets/')) {
        reply.setHeader('cache-control', 'max-age=31536000, immutable');
      } else {
        // 根级静态文件（logo/favicon/apple-touch-icon/theme-boot.js 等）无 hash：
        // 不给头时 Cloudflare 边缘按默认 TTL 缓存 4 小时（实测 max-age=14400 HIT），
        // 换图后用户长时间仍看到旧文件。短 TTL + 允许缓存，兼顾及时性与回源压力。
        reply.setHeader('cache-control', 'public, max-age=300, must-revalidate');
      }
    },
  });
}
