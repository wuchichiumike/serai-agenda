/**
 * Phase 1 测试 5 补强（docs/10）：position 重排「确实发生」且重排行可撤销。
 * 既有测试断言了顺序与唯一性，但唯一性在不重排时也成立；这里补：
 * - 60 连插后最大 position 达到重排后的编号（证明 1e-9 阈值触发了 1..n 重排）；
 * - 相邻间距不跌破 1e-9 不变量（不重排则 60 次折半后 ~8.7e-19）；
 * - 触发重排的那条 change 撤销后，全部 position 精确还原（重排行写前快照）。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { getMonthView } from '../../src/query/month.js';
import { dumpAll, makeCtx, meta, USER_ID, type TestCtx } from '../util.js';

const M = '2026-11';

function positions(t: TestCtx): number[] {
  return getMonthView(t.db, M).todos.map((x) => x.position);
}

describe('position 重排触发与可撤销（docs/03 §5）', () => {
  it('连续 60 次插入同一位置：重排发生过（max position=31）且间距不变量成立', () => {
    const t = makeCtx();
    const base = applyOps(
      t.ctx,
      [{ op: 'todo.add', month: M, text: '基准' }],
      meta(),
    );
    const baseId = Object.values(base.created)[0]!;
    const ids: string[] = [];
    for (let i = 1; i <= 60; i++) {
      const r = applyOps(
        t.ctx,
        [{ op: 'todo.add', month: M, text: `T${i}`, after: baseId }],
        meta(),
      );
      ids.push(Object.values(r.created)[0]!);
    }
    const todos = getMonthView(t.db, M).todos;
    expect(todos.map((x) => x.id)).toEqual([baseId, ...[...ids].reverse()]);

    const ps = positions(t).slice().sort((a, b) => a - b);
    // 第 32 次插入时 b-a=2^-30 < 1e-9 → 32 行重排为 1..32；其后 28 次折半不再触发
    // （下次触发需第 63 次插入）。若从未重排，所有 position ∈ [1,2]，max 不可能 > 2。
    expect(ps[ps.length - 1]).toBe(32);
    // 不变量：任何相邻间距 ≥ 1e-9（不重排则第 60 次后 ≈ 8.7e-19）
    for (let i = 1; i < ps.length; i++) {
      expect(ps[i]! - ps[i - 1]!).toBeGreaterThan(1e-9);
    }
  });

  it('触发重排的 change 可撤销：全部 position 精确还原', () => {
    const t = makeCtx();
    const base = applyOps(
      t.ctx,
      [{ op: 'todo.add', month: M, text: '基准' }],
      meta(),
    );
    const baseId = Object.values(base.created)[0]!;
    for (let i = 1; i <= 31; i++) {
      applyOps(t.ctx, [{ op: 'todo.add', month: M, text: `T${i}`, after: baseId }], meta());
    }
    const before = dumpAll(t.db);
    const r32 = applyOps(
      t.ctx,
      [{ op: 'todo.add', month: M, text: 'T32', after: baseId }],
      meta(),
    );
    // 重排已发生：32 行被重编号为 1..32
    expect(Math.max(...positions(t))).toBe(32);
    undoChange(t.ctx, r32.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(before); // 31 行折半 position 逐一还原
  });
});
