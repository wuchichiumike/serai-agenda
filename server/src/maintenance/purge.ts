/**
 * 过期数据清理（docs/05 maintenance/purge.ts）。
 * sessions 过期行、24 小时前的 login_failures、软删超过 30 天的项目（物理删，
 * FK 级联删 project_items 是期望行为）、30 天前 changes 的 before 快照置 '{}'、
 * 归档超过 7 天的 agent 会话（「开启新对话」滚动归档，docs/04 §网站agent）。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from '../ctx.js';
import { purgeExpiredSessions } from '../auth/sessions.js';

const FAILURE_KEEP_MS = 24 * 3600_000;
const PROJECT_PURGE_MS = 30 * 86400_000;
const SNAPSHOT_KEEP_MS = 30 * 86400_000;
const ARCHIVE_KEEP_MS = 7 * 86400_000;

export type PurgeCounts = {
  sessions: number;
  failures: number;
  projects: number;
  snapshots: number;
  conversations: number;
};

export function purgeOld(db: DatabaseSync, clock: Clock): PurgeCounts {
  const now = clock.now();
  const sessions = purgeExpiredSessions(db, clock);
  const failures = Number(
    db.prepare('DELETE FROM login_failures WHERE at < ?').run(now - FAILURE_KEEP_MS).changes,
  );
  const projects = Number(
    db
      .prepare('DELETE FROM projects WHERE deleted_at IS NOT NULL AND deleted_at < ?')
      .run(now - PROJECT_PURGE_MS).changes,
  );
  const snapshots = Number(
    db
      .prepare("UPDATE changes SET before = '{}' WHERE at < ? AND before <> '{}'")
      .run(now - SNAPSHOT_KEEP_MS).changes,
  );
  // 归档超 7 天的会话物理删。删除顺序（FK 引用链 proposals.message_id → agent_messages 无级联）：
  // 先删 proposals（conversation_id 级联 + message_id 裸引用都要求它先走），
  // 再删 agent_messages，最后删会话行本身；活跃会话（archived_at 为空）永不进此清理。
  const stale = db
    .prepare('SELECT id FROM agent_conversations WHERE archived_at IS NOT NULL AND archived_at < ?')
    .all(now - ARCHIVE_KEEP_MS) as { id: string }[];
  for (const c of stale) {
    db.prepare('DELETE FROM proposals WHERE conversation_id = ?').run(c.id);
    db.prepare('DELETE FROM agent_messages WHERE conversation_id = ?').run(c.id);
    db.prepare('DELETE FROM agent_conversations WHERE id = ?').run(c.id);
  }
  return { sessions, failures, projects, snapshots, conversations: stale.length };
}
