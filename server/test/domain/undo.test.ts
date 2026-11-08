/**
 * Phase 1 测试 4（docs/10）：撤销冲突（docs/03 §8）。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { AppError } from '../../src/errors.js';
import { listChanges, undoChange } from '../../src/domain/undo.js';
import { getDayView } from '../../src/query/day.js';
import { makeCtx, meta, USER_ID } from '../util.js';

const D = '2026-11-09';

describe('UndoConflict（docs/03 §8）', () => {
  it('A 修改某格，B 再修改同一格：撤销 A 返回 UndoConflict；force 时成功', () => {
    const { ctx, db } = makeCtx();
    applyOps(ctx, [{ op: 'slot.set', date: D, hour: 10, text: '初稿' }], meta());
    const a = applyOps(
      ctx,
      [{ op: 'slot.set', date: D, hour: 10, text: 'A 的修改' }],
      meta(),
    );
    const b = applyOps(
      ctx,
      [{ op: 'slot.set', date: D, hour: 10, text: 'B 的修改' }],
      meta(),
    );
    expect(a.changeId).not.toBeNull();
    expect(b.changeId).not.toBeNull();

    let err: unknown;
    try {
      undoChange(ctx, a.changeId!, { userId: USER_ID, role: 'owner' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    const appErr = err as AppError;
    expect(appErr.code).toBe('UndoConflict');
    const details = appErr.details as { keys: { key: string }[] };
    expect(details.keys.map((k) => k.key)).toContain(`slots:${D}/10`);

    // force：成功，格子变成 A 的写前状态（'初稿'）
    const r = undoChange(ctx, a.changeId!, {
      userId: USER_ID,
      role: 'owner',
      force: true,
    });
    expect(r.changeId).not.toBe(a.changeId);
    expect(getDayView(db, D).slots['10']).toBe('初稿');
  });

  it('重复撤销：Conflict；撤销 undo 本身：可行', () => {
    const { ctx, db, clock } = makeCtx();
    const a = applyOps(ctx, [{ op: 'slot.set', date: D, hour: 9, text: 'x' }], meta());
    const u1 = undoChange(ctx, a.changeId!, { userId: USER_ID, role: 'owner' });
    expect(() =>
      undoChange(ctx, a.changeId!, { userId: USER_ID, role: 'owner' }),
    ).toThrowError(expect.objectContaining({ code: 'Conflict' }));
    // 撤销本身也能再撤销：x 回来
    undoChange(ctx, u1.changeId, { userId: USER_ID, role: 'owner' });
    expect(getDayView(db, D).slots['9']).toBe('x');
    expect(listChanges(db, clock, { limit: 10 })).toHaveLength(3);
  });

  it('agent 角色只能撤销自己的 change', () => {
    const { ctx } = makeCtx();
    const a = applyOps(ctx, [{ op: 'slot.set', date: D, hour: 9, text: 'x' }], meta());
    expect(() =>
      undoChange(ctx, a.changeId!, { userId: 'u-agent', role: 'agent' }),
    ).toThrowError(expect.objectContaining({ code: 'Forbidden' }));
  });

  it('undo 推送 change 事件', () => {
    const { ctx, published } = makeCtx();
    const a = applyOps(ctx, [{ op: 'slot.set', date: D, hour: 9, text: 'x' }], meta());
    published.length = 0;
    const u = undoChange(ctx, a.changeId!, { userId: USER_ID, role: 'owner' });
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      type: 'change',
      changeId: u.changeId,
      source: 'undo',
    });
  });
});
