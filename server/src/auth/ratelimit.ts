/**
 * 登录限流（docs/05 auth/ratelimit.ts、docs/01 §5）。
 * 双阈值：同一 (IP, 用户名) 15 分钟内失败 5 次锁 15 分钟；
 * 同一用户名跨全部 IP 15 分钟内失败 20 次也锁 15 分钟。
 * 用户名统一小写；用户不存在时也记失败（不区分「用户不存在」和「密码错」）。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from '../ctx.js';

const WINDOW_MS = 15 * 60_000;
const IP_LIMIT = 5;
const USER_LIMIT = 20;
const PRUNE_OLDER_MS = 24 * 3600_000;

function norm(u: string): string {
  return u.trim().toLowerCase();
}

export function checkLoginAllowed(
  db: DatabaseSync,
  clock: Clock,
  username: string,
  ip: string,
): { ok: true } | { ok: false; retryAfterSec: number } {
  const now = clock.now();
  // 每次检查前顺手删掉 24 小时前的失败记录
  db.prepare('DELETE FROM login_failures WHERE at < ?').run(now - PRUNE_OLDER_MS);

  const u = norm(username);
  let retryAfterMs = 0;

  const ipRow = db
    .prepare(
      `SELECT COUNT(*) AS n, MAX(at) AS last FROM login_failures
       WHERE username = ? AND ip = ? AND at > ?`,
    )
    .get(u, ip, now - WINDOW_MS) as { n: number; last: number | null };
  if (ipRow.n >= IP_LIMIT && ipRow.last !== null) {
    retryAfterMs = Math.max(retryAfterMs, ipRow.last + WINDOW_MS - now);
  }

  const userRow = db
    .prepare(
      `SELECT COUNT(*) AS n, MAX(at) AS last FROM login_failures
       WHERE username = ? AND at > ?`,
    )
    .get(u, now - WINDOW_MS) as { n: number; last: number | null };
  if (userRow.n >= USER_LIMIT && userRow.last !== null) {
    retryAfterMs = Math.max(retryAfterMs, userRow.last + WINDOW_MS - now);
  }

  if (retryAfterMs > 0) {
    return { ok: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
  }
  return { ok: true };
}

export function recordLoginFailure(
  db: DatabaseSync,
  clock: Clock,
  username: string,
  ip: string,
): void {
  db.prepare('INSERT INTO login_failures(username, ip, at) VALUES (?, ?, ?)').run(
    norm(username),
    ip,
    clock.now(),
  );
}

export function clearLoginFailures(db: DatabaseSync, username: string, ip: string): void {
  db.prepare('DELETE FROM login_failures WHERE username = ? AND ip = ?').run(
    norm(username),
    ip,
  );
}
