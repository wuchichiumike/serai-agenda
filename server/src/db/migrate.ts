/**
 * 迁移执行（docs/05 db/migrate.ts、docs/02 §0）。
 * 版本号记在 meta.schema_version；文件按 NNN_name.sql 排序。
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { tx } from './tx.js';

const FILE_RE = /^(\d+)_.+\.sql$/;

export function currentVersion(db: DatabaseSync): number {
  try {
    const row = db
      .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
      .get() as { value: string } | undefined;
    return row ? Number(row.value) : 0;
  } catch {
    return 0; // meta 表不存在
  }
}

function migrationFiles(dir: string): { version: number; file: string }[] {
  return readdirSync(dir)
    .map((name) => {
      const m = FILE_RE.exec(name);
      return m ? { version: Number(m[1]), file: path.join(dir, name) } : null;
    })
    .filter((x): x is { version: number; file: string } => x !== null)
    .sort((a, b) => a.version - b.version);
}

export function pendingMigrationCount(db: DatabaseSync, dir: string): number {
  const cur = currentVersion(db);
  return migrationFiles(dir).filter((m) => m.version > cur).length;
}

export function runMigrations(
  db: DatabaseSync,
  dir: string,
): { from: number; to: number } {
  const from = currentVersion(db);
  let to = from;
  for (const m of migrationFiles(dir)) {
    if (m.version <= to) continue;
    const sql = readFileSync(m.file, 'utf8');
    tx(db, () => {
      db.exec(sql);
      db.prepare(
        `INSERT INTO meta(key, value) VALUES ('schema_version', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      ).run(String(m.version));
    });
    to = m.version;
  }
  if (to > 0) {
    // meta 初始行（docs/02 §1）：created_at 是引导时间，不走业务时钟
    db.prepare(
      `INSERT OR IGNORE INTO meta(key, value) VALUES ('created_at', CAST(strftime('%s','now') AS INTEGER) * 1000)`,
    ).run();
  }
  return { from, to };
}
