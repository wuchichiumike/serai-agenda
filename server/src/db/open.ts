/**
 * 打开 SQLite（docs/05 db/open.ts）。node:sqlite DatabaseSync，WAL。
 */

import { chmodSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function openDb(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec(
    'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;',
  );
  // 数据文件权限 600（内存库跳过）
  if (file !== ':memory:' && existsSync(file)) {
    try {
      chmodSync(file, 0o600);
    } catch {
      /* 只读文件系统等场景不阻塞启动 */
    }
  }
  return db;
}

export type { DatabaseSync };
