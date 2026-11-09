/**
 * Phase 6 验收补刀（qa t13，captain 要点 1）：静态资源真实响应头（真 listen）。
 * inject/MockRequest 拿不到 @fastify/static（send）在 setHeaders 之后写入的
 * 默认 Cache-Control——Phase 2/3 的 inject 测试网眼正在于此（ec5d2a1 修前
 * assets 的 immutable 被 send 默认 'public, max-age=0' 覆盖而测试全绿）。
 * 真 TCP 断言 04 §4：index.html no-cache / assets immutable / /api no-store /
 * 未登录 GET / 返回 index.html / 未知路径回退 index.html。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { makeCtx, testConfig, T0, type TestCtx } from '../util.js';
import { buildApp } from '../../src/http/app.js';

const DIST = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../web/dist');
const HAVE_DIST = existsSync(path.join(DIST, 'index.html'));

const PORT = 18947;
const BASE = `http://127.0.0.1:${PORT}`;

let t: TestCtx;
let app: FastifyInstance;

beforeAll(async () => {
  t = makeCtx(T0);
  const config = testConfig();
  config.port = PORT;
  t.ctx.config = config;
  app = await buildApp(t.ctx);
  await app.listen({ host: '127.0.0.1', port: PORT });
});

afterAll(async () => {
  await app.close();
});

describe.skipIf(!HAVE_DIST)('静态资源真实响应头（docs/04 §4，真 listen 非 inject；需先 pnpm build）', () => {
  it('GET / 未登录 200 index.html，Cache-Control: no-cache', async () => {
    const r = await fetch(`${BASE}/`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/html');
    expect(r.headers.get('cache-control')).toBe('no-cache');
    expect(await r.text()).toContain('id="root"');
  });

  it('assets/*（带 hash）返回 max-age=31536000, immutable', async () => {
    const idx = await (await fetch(`${BASE}/`)).text();
    const m = /assets\/[\w.-]+\.js/.exec(idx);
    expect(m, 'index.html 应引用 hashed asset').toBeTruthy();
    const r = await fetch(`${BASE}/${m![0]}`);
    expect(r.status).toBe(200);
    // send 默认头（public, max-age=0）不得覆盖 setHeaders（ec5d2a1 回归）
    expect(r.headers.get('cache-control')).toBe('max-age=31536000, immutable');
  });

  it('/api/* 一律 no-store', async () => {
    const r = await fetch(`${BASE}/api/health`);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('未知非 /api 路径回退 index.html（no-cache）', async () => {
    const r = await fetch(`${BASE}/some/missing/path`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/html');
    expect(r.headers.get('cache-control')).toBe('no-cache');
  });

  it('[Project-v2] /assets/* 缺失 → 404 no-store，绝不回退 index.html（部署窗口污染回归钉）', async () => {
    const r = await fetch(`${BASE}/assets/index-nonexistent00.js`);
    expect(r.status).toBe(404);
    expect(r.headers.get('content-type') ?? '').not.toContain('text/html');
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
});
