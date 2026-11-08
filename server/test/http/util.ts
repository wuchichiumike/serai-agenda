/**
 * Phase 2 HTTP 测试基建：内存库 + 注入时钟 + 真实哈希账号 + Fastify inject。
 * 约定（captain 交接 4）：inject 的 Host 用 127.0.0.1:8080（在允许列表）。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { makeCtx, testConfig, T0, type TestCtx } from '../util.js';
import type { Config } from '../../src/config.js';
import { syncUsersFromConfig } from '../../src/auth/users.js';
import { buildApp } from '../../src/http/app.js';
import { createSession } from '../../src/auth/sessions.js';

export const OWNER = { username: 'testuser', password: 'testpassword123' };
export const AGENT = { username: 'botuser', password: 'agentpassword456' };
export const HOST = '127.0.0.1:8080';
export const ORIGIN = 'http://127.0.0.1:8080';

export type LogEntry = { level: string; msg: string; fields?: Record<string, unknown> };

export type TestApp = {
  app: FastifyInstance;
  t: TestCtx;
  db: DatabaseSync;
  config: Config;
  logs: LogEntry[];
  /** 登录并返回 cookie 值（含完整 Set-Cookie 原文） */
  loginCookie(username?: string, password?: string): Promise<{ cookie: string; setCookie: string; status: number }>;
  /** 换 bearer token */
  loginToken(username?: string, password?: string, client?: string): Promise<{ token: string; status: number }>;
  inject: (opts: InjectOptions) => Promise<LightMyRequestResponse>;
};

export async function makeApp(
  over: { agent?: boolean; logLevel?: string } = {},
): Promise<TestApp> {
  const t = makeCtx(T0);
  const config = testConfig();
  config.logLevel = over.logLevel ?? 'silent';
  if (over.agent) config.agent = { ...AGENT };
  t.ctx.config = config;
  const logs: LogEntry[] = [];
  t.ctx.log = {
    debug: (m, f) => logs.push({ level: 'debug', msg: m, fields: f }),
    info: (m, f) => logs.push({ level: 'info', msg: m, fields: f }),
    warn: (m, f) => logs.push({ level: 'warn', msg: m, fields: f }),
    error: (m, f) => logs.push({ level: 'error', msg: m, fields: f }),
  };
  await syncUsersFromConfig(t.db, config, t.clock);
  const app = await buildApp(t.ctx);
  await app.ready();

  async function loginCookie(username = OWNER.username, password = OWNER.password) {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: HOST },
      payload: { username, password },
    });
    const setCookie = r.headers['set-cookie'];
    const raw = Array.isArray(setCookie) ? (setCookie[0] ?? '') : (setCookie ?? '');
    const m = /sa_session=([^;]*)/.exec(raw);
    return { cookie: m ? `sa_session=${m[1]}` : '', setCookie: raw, status: r.statusCode };
  }

  async function loginToken(username = OWNER.username, password = OWNER.password, client?: string) {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/token',
      headers: { host: HOST },
      payload: { username, password, ...(client ? { client } : {}) },
    });
    const body = r.json() as { token?: string };
    return { token: body.token ?? '', status: r.statusCode };
  }

  return {
    app,
    t,
    db: t.db,
    config,
    logs,
    loginCookie,
    loginToken,
    inject: (opts) =>
      app.inject({ ...opts, headers: { host: HOST, ...(opts.headers ?? {}) } }),
  };
}

/** 直接造一个 cookie 会话（跳过 scrypt，加速非登录用例） */
export function cookieFor(t: TestCtx, userId: string): string {
  const { token } = createSession(t.db, t.clock, {
    userId,
    kind: 'cookie',
    ttlMs: 30 * 86400_000,
  });
  return `sa_session=${token}`;
}

export function bearerFor(t: TestCtx, userId: string, client?: string): string {
  const { token } = createSession(t.db, t.clock, {
    userId,
    kind: 'bearer',
    ttlMs: 24 * 3600_000,
    client,
  });
  return token;
}

export function userId(t: TestCtx, username: string): string {
  const row = t.db
    .prepare('SELECT id FROM users WHERE username = ?')
    .get(username) as { id: string } | undefined;
  if (!row) throw new Error(`user ${username} 不存在`);
  return row.id;
}

/** 写一条最简 Op（slot.set），用于 source/undo 断言 */
export const SLOT_OP = {
  op: 'slot.set',
  date: '2026-11-09',
  hour: 9,
  text: '开会',
} as const;

export const CSRF = { origin: ORIGIN, 'x-agenda-csrf': '1' };
