/**
 * 会话（docs/05 auth/sessions.ts、docs/01 §5）。
 * cookie token = base64url(randomBytes(32))；bearer token = 'sat_' + base64url(randomBytes(32))。
 * 数据库只存 sha256(token) 的十六进制。
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Role, SessionBrief } from '@serai-agenda/shared';
import type { Clock } from '../ctx.js';

export type SessionKind = 'cookie' | 'bearer';

export type SessionRow = {
  id: string;
  token_hash: string;
  user_id: string;
  kind: SessionKind;
  client: string | null;
  created_at: number;
  last_seen: number;
  expires_at: number;
  ip: string | null;
  user_agent: string | null;
};

export type ResolvedUser = {
  id: string;
  username: string;
  role: Role;
  disabled: number;
};

export function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function newToken(kind: SessionKind): string {
  const b = randomBytes(32).toString('base64url');
  return kind === 'bearer' ? `sat_${b}` : b;
}

const TOUCH_INTERVAL_MS = 5 * 60_000; // last_seen 超过 5 分钟才写库

export function createSession(
  db: DatabaseSync,
  clock: Clock,
  input: {
    userId: string;
    kind: SessionKind;
    ttlMs: number;
    client?: string;
    ip?: string;
    userAgent?: string;
  },
): { token: string; session: SessionRow } {
  const now = clock.now();
  const token = newToken(input.kind);
  const session: SessionRow = {
    id: randomUUID(),
    token_hash: tokenHash(token),
    user_id: input.userId,
    kind: input.kind,
    client: input.client ?? null,
    created_at: now,
    last_seen: now,
    expires_at: now + input.ttlMs,
    ip: input.ip ?? null,
    user_agent: input.userAgent ?? null,
  };
  db.prepare(
    `INSERT INTO sessions(id, token_hash, user_id, kind, client, created_at, last_seen, expires_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    session.id,
    session.token_hash,
    session.user_id,
    session.kind,
    session.client,
    session.created_at,
    session.last_seen,
    session.expires_at,
    session.ip,
    session.user_agent,
  );
  return { token, session };
}

export function resolveSession(
  db: DatabaseSync,
  clock: Clock,
  token: string,
  kind: SessionKind,
): { session: SessionRow; user: ResolvedUser } | null {
  const row = db
    .prepare(
      `SELECT s.id, s.token_hash, s.user_id, s.kind, s.client, s.created_at, s.last_seen,
              s.expires_at, s.ip, s.user_agent,
              u.username AS u_username, u.role AS u_role, u.disabled AS u_disabled
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.kind = ?`,
    )
    .get(tokenHash(token), kind) as
    | (SessionRow & { u_username: string; u_role: Role; u_disabled: number })
    | undefined;
  if (!row) return null;
  if (row.expires_at <= clock.now() || row.u_disabled === 1) return null;
  const { u_username, u_role, u_disabled, ...session } = row;
  return {
    session,
    user: { id: session.user_id, username: u_username, role: u_role, disabled: u_disabled },
  };
}

/** 滑动续期，只用于 cookie 会话；last_seen 距今 ≤5 分钟时不写库 */
export function touchSession(
  db: DatabaseSync,
  clock: Clock,
  sessionId: string,
  ttlMs: number,
): void {
  const now = clock.now();
  const row = db
    .prepare('SELECT last_seen FROM sessions WHERE id = ?')
    .get(sessionId) as { last_seen: number } | undefined;
  if (!row) return;
  if (now - row.last_seen <= TOUCH_INTERVAL_MS) return;
  db.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?').run(
    now,
    now + ttlMs,
    sessionId,
  );
}

export function deleteSession(db: DatabaseSync, sessionId: string): void {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
}

export function listSessions(db: DatabaseSync, clock: Clock): SessionBrief[] {
  const rows = db
    .prepare(
      'SELECT * FROM sessions WHERE expires_at > ? ORDER BY last_seen DESC',
    )
    .all(clock.now()) as SessionRow[];
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    client: r.client,
    createdAt: r.created_at,
    lastSeen: r.last_seen,
    expiresAt: r.expires_at,
    ip: r.ip,
    userAgent: r.user_agent,
  }));
}

export function purgeExpiredSessions(db: DatabaseSync, clock: Clock): number {
  const r = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(clock.now());
  return Number(r.changes);
}
