/**
 * Phase 1 测试 3（docs/10）：合并（coalesce，docs/03 §4）。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { listChanges } from '../../src/domain/undo.js';
import { getDayView } from '../../src/query/day.js';
import { makeCtx, meta, USER_ID } from '../util.js';

const D = '2026-11-09';
const key = `days:${D}#summary`;
const web = (coalesceKey?: string) => meta({ source: 'web', coalesceKey });

describe('coalesce（docs/03 §4）', () => {
  it('60 秒内同一个 coalesceKey 只产生 1 条 change', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: '今' }], web(key));
    clock.advance(10_000);
    const r2 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: '今天' }], web(key));
    clock.advance(45_000);
    const r3 = applyOps(
      ctx,
      [{ op: 'day.patch', date: D, summary: '今天很顺' }],
      web(key),
    );
    expect(r2.changeId).toBe(r1.changeId);
    expect(r3.changeId).toBe(r1.changeId);
    const items = listChanges(db, clock, { limit: 10 });
    expect(items).toHaveLength(1);
    expect(getDayView(db, D).summary).toBe('今天很顺');
    // 合并后 summary 是字段级描述
    expect(items[0]!.summary).toContain('编辑');
    expect(items[0]!.summary).toContain('今日小结');
  });

  it('撤销合并后的 change：一次退回第一段输入之前', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: '今' }], web(key));
    clock.advance(5_000);
    applyOps(ctx, [{ op: 'day.patch', date: D, summary: '今天' }], web(key));
    clock.advance(5_000);
    applyOps(ctx, [{ op: 'day.patch', date: D, summary: '今天很顺' }], web(key));
    undoChange(ctx, r1.changeId!, { userId: USER_ID, role: 'owner' });
    expect(getDayView(db, D).summary).toBe('');
  });

  it('61 秒后开始新的一条 change', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    clock.advance(61_000);
    const r2 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'ab' }], web(key));
    expect(r2.changeId).not.toBe(r1.changeId);
    expect(listChanges(db, clock, { limit: 10 })).toHaveLength(2);
  });

  it('不同的 key 不合并', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    const r2 = applyOps(
      ctx,
      [{ op: 'slot.set', date: D, hour: 9, text: '开会' }],
      web(`slots:${D}/9`),
    );
    expect(r2.changeId).not.toBe(r1.changeId);
    expect(listChanges(db, clock, { limit: 10 })).toHaveLength(2);
  });

  it('source 不是 web 时不合并；无 coalesceKey 不合并', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], meta());
    const r2 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'ab' }], meta());
    expect(r2.changeId).not.toBe(r1.changeId);
    const r3 = applyOps(
      ctx,
      [{ op: 'day.patch', date: D, summary: 'abc' }],
      meta({ source: 'web' }),
    );
    expect(r3.changeId).not.toBe(r2.changeId);
    expect(listChanges(db, clock, { limit: 10 })).toHaveLength(3);
  });

  it('被撤销过的 change 不再作为合并目标', () => {
    const { ctx } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    undoChange(ctx, r1.changeId!, { userId: USER_ID, role: 'owner' });
    const r2 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'b' }], web(key));
    expect(r2.changeId).not.toBe(r1.changeId);
  });
});
