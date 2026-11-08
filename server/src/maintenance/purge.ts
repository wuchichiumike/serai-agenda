/**
 * 过期数据清理（docs/05 maintenance/purge.ts）。
 * sessions 过期行、24 小时前的 login_failures、软删超过 30 天的项目（物理删，
 * FK 级联删 project_items 是期望行为）、30 天前 changes 的 before 快照置 '{}'。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from '../ctx.js';
import { purgeExpiredSessions } from '../auth/sessions.js';

const FAILURE_KEEP_MS = 24 * 3600_000;
const PROJECT_PURGE_MS = 30 * 86400_000;
const SNAPSHOT_KEEP_MS = 30 * 86400_000;

export type PurgeCounts = {
  sessions: number;
  failures: number;
  projects: number;
  snapshots: number;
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
  return { sessions, failures, projects, snapshots };
}
