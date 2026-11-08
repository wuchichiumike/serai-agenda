/**
 * dryRun 预览（docs/03 §7）：在只读事务里模拟执行（BEGIN 后执行再 ROLLBACK），
 * 为每个 Op 产出 OpPreview。提案（07）和 /api/ops 的 dryRun 都用它。
 */

import type { OpPreview } from '@serai-agenda/shared';
import { parseOps, todayYmd } from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { readOnlySimulation } from '../db/tx.js';
import { preassignIds } from './ops/common.js';
import { handlerFor } from './ops/index.js';
import type { ApplyExtra } from './ops/types.js';

export function previewOps(ctx: AppCtx, rawOps: unknown): OpPreview[] {
  const ops = parseOps(rawOps);
  const created: Record<string, string> = {};
  preassignIds(ops, created);
  const now = ctx.clock.now();
  const today = todayYmd(now, ctx.config.tzName);
  return readOnlySimulation(ctx.db, () => {
    const previews: OpPreview[] = [];
    for (const op of ops) {
      const h = handlerFor(op);
      const extra: ApplyExtra = { keys: [], before: {} };
      previews.push(h.preview(op, ctx.db, today));
      h.apply(op, ctx.db, now, created, extra);
    }
    return previews;
  });
}
