/**
 * [DefectFix-DG5G6] G5-1 · coalesce 合并的历史 ops 不经重验。
 * 钉「strict 语义下行为不变」：合并路径只做 JSON.parse + 拼接存储，
 * 从不对合并数组重跑 parseOps/OpsSchema——
 * 非 strict 下重验会 strip 历史未知键，strict 下重验会直接抛 400，
 * 两种都不允许发生（sol-D 报告 D1-c 的结论：strict 不追溯校验历史记录）。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { getDayView } from '../../src/query/day.js';
import { makeCtx, meta, USER_ID } from '../util.js';

const D = '2026-11-09';
const key = `days:${D}#summary`;
const web = (coalesceKey?: string) => meta({ source: 'web', coalesceKey });

function storedOps(db: ReturnType<typeof makeCtx>['db'], id: string): unknown[] {
  const row = db.prepare('SELECT ops FROM changes WHERE id = ?').get(id) as { ops: string };
  return JSON.parse(row.ops) as unknown[];
}

describe('dG5 · coalesce 合并历史 ops 不经重验（strict 不影响合并）', () => {
  it('基线回归：干净合并 = 历史 ops + 新 ops 顺序拼接', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    clock.advance(10_000);
    const r2 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'ab' }], web(key));
    expect(r2.changeId).toBe(r1.changeId);
    expect(storedOps(db, r1.changeId!)).toEqual([
      { op: 'day.patch', date: D, summary: 'a' },
      { op: 'day.patch', date: D, summary: 'ab' },
    ]);
  });

  it('历史条目含未知键：合并成功且该条目原样保留（不 strip、不拒绝）', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    // 模拟 changes 表里的历史记录：ops 带 strict 会拒绝、非 strict 会 strip 的未知键
    const legacy = [{ op: 'day.patch', date: D, summary: 'a', bogusKey: 1 }];
    db.prepare('UPDATE changes SET ops = ? WHERE id = ?').run(
      JSON.stringify(legacy),
      r1.changeId!,
    );
    clock.advance(10_000);
    const r2 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'ab' }], web(key));
    expect(r2.changeId).toBe(r1.changeId); // 命中合并，不因历史形态报错
    expect(storedOps(db, r1.changeId!)).toEqual([
      ...legacy, // 原样：bogusKey 还在 → 证明没有对合并数组重跑 parse
      { op: 'day.patch', date: D, summary: 'ab' },
    ]);
  });

  it('合并数组不受 OpsSchema 200 项上限重验：累计 201 条仍成功', () => {
    const { ctx, db, clock } = makeCtx();
    const slotKey = `slots:${D}/9`;
    const r1 = applyOps(
      ctx,
      [{ op: 'slot.set', date: D, hour: 9, text: 't0' }],
      web(slotKey),
    );
    // 199 条同字段键历史 ops，再合并 2 条 → 共 201 > MAX_OPS_PER_CHANGE
    const legacy = Array.from({ length: 199 }, (_, i) => ({
      op: 'slot.set',
      date: D,
      hour: 9,
      text: `t${i}`,
    }));
    db.prepare('UPDATE changes SET ops = ? WHERE id = ?').run(
      JSON.stringify(legacy),
      r1.changeId!,
    );
    clock.advance(10_000);
    expect(() =>
      applyOps(
        ctx,
        [
          { op: 'slot.set', date: D, hour: 9, text: 'a' },
          { op: 'slot.set', date: D, hour: 9, text: 'ab' },
        ],
        web(slotKey),
      ),
    ).not.toThrow();
    expect(storedOps(db, r1.changeId!)).toHaveLength(201);
  });

  it('新写入侧仍照常校验：类型非法（summary 非字符串）整体抛错，历史行不被触碰', () => {
    // summary:123 是真实类型错误，非 strict 与 strict 下都拒绝 → 断言在两个语义下都成立
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    clock.advance(10_000);
    expect(() =>
      applyOps(ctx, [{ op: 'day.patch', date: D, summary: 123 }], web(key)),
    ).toThrow();
    expect(storedOps(db, r1.changeId!)).toEqual([{ op: 'day.patch', date: D, summary: 'a' }]);
  });

  it('合并后的 change 一次撤销退回最早写前状态（快照语义，不重放合并 ops）', () => {
    const { ctx, db, clock } = makeCtx();
    const r1 = applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'a' }], web(key));
    clock.advance(5_000);
    applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'ab' }], web(key));
    clock.advance(5_000);
    applyOps(ctx, [{ op: 'day.patch', date: D, summary: 'abc' }], web(key));
    undoChange(ctx, r1.changeId!, { userId: USER_ID, role: 'owner' });
    expect(getDayView(db, D).summary).toBe('');
  });
});
