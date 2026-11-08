/**
 * 事务工具（docs/05 db/tx.ts）。不支持嵌套：检测到已在事务中时直接执行 fn。
 */

import type { DatabaseSync } from 'node:sqlite';

export function tx<T>(
  db: DatabaseSync,
  fn: () => T,
  mode: 'IMMEDIATE' | 'DEFERRED' = 'IMMEDIATE',
): T {
  if (db.isTransaction) return fn();
  db.exec(`BEGIN ${mode}`);
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* 已被 SQLite 回滚（如 ON CONFLICT 触发） */
    }
    throw e;
  }
}

/** 只读模拟：BEGIN; fn(); ROLLBACK（previewOps 用，写入不落盘） */
export function readOnlySimulation<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('ROLLBACK');
    return r;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* noop */
    }
    throw e;
  }
}
