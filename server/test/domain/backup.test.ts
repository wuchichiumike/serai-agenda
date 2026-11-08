/**
 * Phase 1：backupNow / pruneBackups 冒烟（docs/05 maintenance/backup.ts）。
 */

import { existsSync, mkdtempSync, readdirSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import {
  backupNow,
  hasDailyBackupToday,
  pruneBackups,
} from '../../src/maintenance/backup.js';
import { makeCtx, meta, T0 } from '../util.js';

describe('backup', () => {
  it('VACUUM INTO 生成可用备份；剪除过期文件', () => {
    const { ctx, db } = makeCtx();
    applyOps(
      ctx,
      [{ op: 'slot.set', date: '2026-11-09', hour: 9, text: '组会' }],
      meta(),
    );
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-backup-'));
    const file = backupNow(db, dir, 'manual', T0);
    expect(existsSync(file)).toBe(true);
    expect(path.basename(file)).toMatch(/^agenda-\d{8}-\d{6}-manual\.db$/);

    // 备份文件是完整数据库，可打开并读到数据
    const restored = new DatabaseSync(file, { readOnly: true });
    const row = restored
      .prepare("SELECT text FROM slots WHERE date = '2026-11-09' AND hour = 9")
      .get() as {
      text: string;
    };
    expect(row.text).toBe('组会');
    restored.close();

    expect(hasDailyBackupToday(dir, T0)).toBe(false); // manual 不算 daily
    backupNow(db, dir, 'daily', T0 + 1000);
    expect(hasDailyBackupToday(dir, T0)).toBe(true);

    // 把 manual 的 mtime 调到 20 天前，keepDays=14 应剪掉它
    const old = new Date(T0 - 20 * 86400000);
    utimesSync(file, old, old);
    const removed = pruneBackups(dir, 14, T0);
    expect(removed).toBe(1);
    expect(readdirSync(path.join(dir, 'backups'))).toHaveLength(1);
  });
});
