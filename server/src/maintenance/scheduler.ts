/**
 * 维护调度（docs/05 maintenance/scheduler.ts）。
 * 启动时若当天没有 daily 备份立刻补一次；之后每小时检查：本地时间 03:00 以后
 * 当天还没有 daily 备份就备份，然后 pruneBackups + purgeOld。
 * 返回 stop 函数。
 */

import type { AppCtx } from '../ctx.js';
import { backupNow, hasDailyBackupToday, pruneBackups } from './backup.js';
import { purgeOld } from './purge.js';

const CHECK_INTERVAL_MS = 3600_000;
const DAILY_HOUR = 3; // 03:00 以后

export function runDailyMaintenance(ctx: AppCtx): void {
  const now = ctx.clock.now();
  const d = new Date(now);
  if (d.getHours() >= DAILY_HOUR && !hasDailyBackupToday(ctx.config.dataDir, now)) {
    try {
      const file = backupNow(ctx.db, ctx.config.dataDir, 'daily', now);
      ctx.log.info(`daily backup: ${file}`);
    } catch (e) {
      ctx.log.error('daily backup failed', {
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }
  const pruned = pruneBackups(ctx.config.dataDir, ctx.config.backupKeepDays, now);
  const counts = purgeOld(ctx.db, ctx.clock);
  if (pruned > 0 || counts.sessions + counts.failures + counts.projects + counts.snapshots > 0) {
    ctx.log.info('maintenance', { prunedBackups: pruned, ...counts });
  }
}

export function startScheduler(ctx: AppCtx): () => void {
  // 启动时检查今天是否已有 daily 备份，没有就立刻备份一次（不看钟点）
  if (!hasDailyBackupToday(ctx.config.dataDir, ctx.clock.now())) {
    try {
      const file = backupNow(ctx.db, ctx.config.dataDir, 'daily', ctx.clock.now());
      ctx.log.info(`daily backup (startup): ${file}`);
    } catch (e) {
      ctx.log.error('startup backup failed', {
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }
  const timer = setInterval(() => runDailyMaintenance(ctx), CHECK_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
