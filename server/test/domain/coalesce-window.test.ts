/**
 * Phase 1 测试 3 补强（docs/10）：合并窗口边界。
 * docs/03 §4「updated_at 距今不超过 60 秒」→ 恰好 60.000s 合并，60.001s 新开。
 * 既有测试只测了 55s/61s，这里钉死边界语义（实现用 `> WINDOW` 判新开）。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { listChanges } from '../../src/domain/undo.js';
import { makeCtx, meta } from '../util.js';

const D = '2026-11-09';
const key = `days:${D}#summary`;
const web = (k: string) => meta({ source: 'web', coalesceKey: k });

describe('coalesce 60 秒窗口边界（docs/03 §4）', () => {
  it('恰好 60.000s：合并进同一条 change', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    clock.advance(60_000);
    const r2 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'ab' }], web(key));
    expect(r2.changeId).toBe(r1.changeId);
    expect(listChanges(db, clock, { limit: 10 })).toHaveLength(1);
  });

  it('60.001s：新开一条 change', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    clock.advance(60_001);
    const r2 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'ab' }], web(key));
    expect(r2.changeId).not.toBe(r1.changeId);
    expect(listChanges(db, clock, { limit: 10 })).toHaveLength(2);
  });

  it('合并刷新 updated_at：链式 3×59s 全程一条 change', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    clock.advance(59_000);
    applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'ab' }], web(key));
    clock.advance(59_000);
    const r3 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'abc' }], web(key));
    expect(r3.changeId).toBe(r1.changeId); // 距首条 118s，但距最近一次 59s
    expect(listChanges(db, clock, { limit: 10 })).toHaveLength(1);
  });

  it('跨 session 不合并（同 key 同字段）', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    const r2 = applyOps(
      ctx,
      [{ op: 'day.patch', date: D, summary: 'ab' }],
      meta({ source: 'web', coalesceKey: key, sessionId: 'sess-2' }),
    );
    expect(r2.changeId).not.toBe(r1.changeId);
    expect(listChanges(db, clock, { limit: 10 })).toHaveLength(2);
  });
});
