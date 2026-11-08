/**
 * 账号同步（docs/05 auth/users.ts）。以 .env 为唯一事实源（D8）：
 * - 行不存在 → 哈希后插入；
 * - 行存在 → 先 verifyPassword 判断密码是否变化，密码未变不重哈希（盐每次不同，
 *   重哈希会让 hash 一直变化）；密码或用户名变了 → 更新并删除该用户所有 sessions。
 * - config.agent 为空时，库里的 agent 行置 disabled=1 并删其 sessions。
 * 「同一角色」= role + 库里唯一那一行，改用户名不会重复插入。
 */

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Role } from '@serai-agenda/shared';
import type { Config } from '../config.js';
import type { Clock } from '../ctx.js';
import { hashPassword, verifyPassword } from './password.js';

export type UserRow = {
  id: string;
  username: string;
  role: Role;
  pw_hash: string;
  disabled: number;
  created_at: number;
  updated_at: number;
};

export function findUserByUsername(db: DatabaseSync, username: string): UserRow | null {
  const row = db
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(username.trim().toLowerCase()) as UserRow | undefined;
  return row ?? null;
}

function findUserByRole(db: DatabaseSync, role: Role): UserRow | null {
  const row = db.prepare('SELECT * FROM users WHERE role = ?').get(role) as
    | UserRow
    | undefined;
  return row ?? null;
}

function deleteSessionsOf(db: DatabaseSync, userId: string): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

/**
 * 把 (role, username, password) 同步到 users 表。
 * 返回 true 表示发生了「密码/用户名变更」，调用方语义上需要让旧会话下线。
 */
async function syncOne(
  db: DatabaseSync,
  clock: Clock,
  role: Role,
  username: string,
  password: string,
): Promise<void> {
  const now = clock.now();
  const row = findUserByRole(db, role);
  if (!row) {
    const hash = await hashPassword(password);
    db.prepare(
      `INSERT INTO users(id, username, role, pw_hash, disabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)`,
    ).run(randomUUID(), username, role, hash, now, now);
    return;
  }
  const passwordOk = await verifyPassword(password, row.pw_hash);
  if (passwordOk && row.username === username && row.disabled === 0) return;
  // 密码变了 / 用户名变了 / 之前被禁用 → 更新并让已登录设备全部下线
  const hash = passwordOk ? row.pw_hash : await hashPassword(password);
  db.prepare(
    'UPDATE users SET username = ?, pw_hash = ?, disabled = 0, updated_at = ? WHERE id = ?',
  ).run(username, hash, now, row.id);
  deleteSessionsOf(db, row.id);
}

export async function syncUsersFromConfig(
  db: DatabaseSync,
  config: Config,
  clock: Clock,
): Promise<void> {
  await syncOne(db, clock, 'owner', config.owner.username, config.owner.password);
  if (config.agent) {
    await syncOne(db, clock, 'agent', config.agent.username, config.agent.password);
  } else {
    const agentRow = findUserByRole(db, 'agent');
    if (agentRow && agentRow.disabled === 0) {
      db.prepare('UPDATE users SET disabled = 1, updated_at = ? WHERE id = ?').run(
        clock.now(),
        agentRow.id,
      );
      deleteSessionsOf(db, agentRow.id);
    }
  }
}
