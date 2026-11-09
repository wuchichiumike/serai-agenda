/**
 * Phase 1 测试工具：内存库 + 假时钟 + 静默日志的 AppCtx（docs/10 Phase 1 测试约定）。
 */

import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { Config } from '../src/config.js';
import type { AppCtx, Clock } from '../src/ctx.js';
import { silentLog } from '../src/ctx.js';
import { runMigrations } from '../src/db/migrate.js';
import { EventBus, type ChangeEventMsg } from '../src/events/bus.js';
import type { ApplyMeta } from '../src/domain/apply.js';
import type { Row } from '../src/domain/rows.js';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));
const MIGRATIONS = MIGRATIONS_DIR;

export const USER_ID = 'u-11111111-1111-4111-8111-111111111111';
export const SESSION_ID = 'sess-1';
/** 2026-11-09T04:00Z = Asia/Shanghai 2026-11-09 12:00 */
export const T0 = Date.UTC(2026, 10, 9, 4, 0, 0);
export const TODAY = '2026-11-09';

export function testConfig(dataDir?: string): Config {
  return {
    host: '127.0.0.1',
    port: 8080,
    dataDir: dataDir ?? mkdtempSync(path.join(os.tmpdir(), 'serai-test-')),
    tzName: 'Asia/Shanghai',
    accessMode: 'cloudflare',
    publicOrigins: [new URL('https://agenda.serainetwork.com')],
    owner: { username: 'testuser', password: 'testpassword123' },
    agent: null,
    sessionTtlMs: 30 * 86400_000,
    tokenTtlMs: 24 * 3600_000,
    cookieSecure: false,
    llm: null,
    backupKeepDays: 14,
    logLevel: 'info',
    version: '0.0.0-test',
  };
}

export type TestCtx = {
  ctx: AppCtx;
  db: DatabaseSync;
  clock: { now(): number; set(ms: number): void; advance(ms: number): void };
  published: ChangeEventMsg[];
};

export function makeCtx(now: number = T0): TestCtx {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  runMigrations(db, MIGRATIONS);
  db.prepare(
    `INSERT INTO users(id, username, role, pw_hash, disabled, created_at, updated_at)
     VALUES (?, 'testuser', 'owner', 'scrypt$15$8$1$AA$AA', 0, ?, ?)`,
  ).run(USER_ID, now, now);
  db.prepare(
    `INSERT INTO sessions(id, token_hash, user_id, kind, created_at, last_seen, expires_at)
     VALUES (?, 'hash', ?, 'cookie', ?, ?, ?)`,
  ).run(SESSION_ID, USER_ID, now, now, now + 86400000);

  let cur = now;
  const clock: Clock & { set(ms: number): void; advance(ms: number): void } = {
    now: () => cur,
    set: (ms) => {
      cur = ms;
    },
    advance: (ms) => {
      cur += ms;
    },
  };
  const bus = new EventBus();
  const published: ChangeEventMsg[] = [];
  bus.subscribe((e) => published.push(e));
  const ctx: AppCtx = { db, config: testConfig(), clock, bus, log: silentLog };
  return { ctx, db, clock, published };
}

export function meta(over: Partial<ApplyMeta> = {}): ApplyMeta {
  return { userId: USER_ID, sessionId: SESSION_ID, source: 'api', ...over };
}

/** 业务表全量导出（忽略 updated_at），用于可逆性比较 */
export const BIZ_TABLES = [
  'days',
  'slots',
  'months',
  'todos',
  'habits',
  'years',
  'list_items',
  'readings',
  'movies',
  'projects',
  'project_items',
  'project_groups', // [Project-v2 p1] 组表纳入全量导出（可逆性比较）
] as const;

export function dumpAll(db: DatabaseSync): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const t of BIZ_TABLES) {
    const rows = db.prepare(`SELECT * FROM ${t}`).all() as Row[];
    out[t] = rows.map((r) => {
      const slim: Row = {};
      for (const [k, v] of Object.entries(r)) if (k !== 'updated_at') slim[k] = v;
      return JSON.stringify(slim);
    });
    out[t]!.sort();
  }
  return out;
}

/** 可复现随机数（mulberry32） */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
