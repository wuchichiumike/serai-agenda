/**
 * 备份（docs/05 maintenance/backup.ts、docs/09 §6）。
 * 路径全部由代码生成，不接受外部输入。
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export type BackupTag = 'daily' | 'pre-migrate' | 'manual';

function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(
    d.getMinutes(),
  )}${p(d.getSeconds())}`;
}

export function backupNow(
  db: DatabaseSync,
  dataDir: string,
  tag: BackupTag,
  now: number = Date.now(),
): string {
  const dir = path.join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `agenda-${stamp(now)}-${tag}.db`);
  if (existsSync(file)) unlinkSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  chmodSync(file, 0o600);
  return file;
}

/** 删除超过 keepDays 的备份文件；返回删除数 */
export function pruneBackups(
  dataDir: string,
  keepDays: number,
  now: number = Date.now(),
): number {
  const dir = path.join(dataDir, 'backups');
  if (!existsSync(dir)) return 0;
  const cutoff = now - keepDays * 86400_000;
  let removed = 0;
  for (const name of readdirSync(dir)) {
    if (!/^agenda-\d{8}-\d{6}-(daily|pre-migrate|manual)\.db$/.test(name)) continue;
    const full = path.join(dir, name);
    try {
      if (statSync(full).mtimeMs < cutoff) {
        unlinkSync(full);
        removed++;
      }
    } catch {
      /* 文件已被其它进程删除 */
    }
  }
  return removed;
}

/** 当天（本地日）是否已有 daily 备份 */
export function hasDailyBackupToday(dataDir: string, now: number = Date.now()): boolean {
  const dir = path.join(dataDir, 'backups');
  if (!existsSync(dir)) return false;
  const d = new Date(now);
  const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate(),
  ).padStart(2, '0')}`;
  return readdirSync(dir).some(
    (n) => n.startsWith(`agenda-${day}-`) && n.endsWith('-daily.db'),
  );
}
