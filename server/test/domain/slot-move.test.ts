/**
 * Phase 1 测试 2（docs/10）：slot.move 的 fail / overwrite / swap / 源不存在 / 跨天。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { AppError } from '../../src/errors.js';
import { undoChange } from '../../src/domain/undo.js';
import { getDayView } from '../../src/query/day.js';
import { makeCtx, meta, USER_ID } from '../util.js';

function seed(): ReturnType<typeof makeCtx> {
  const t = makeCtx();
  applyOps(
    t.ctx,
    [
      { op: 'slot.set', date: '2026-11-09', hour: 9, text: '组会' },
      { op: 'slot.set', date: '2026-11-09', hour: 10, text: '写论文' },
    ],
    meta(),
  );
  return t;
}

function slots(db: ReturnType<typeof makeCtx>['db']) {
  const d = getDayView(db, '2026-11-09').slots;
  return { h9: d['9'], h10: d['10'] };
}

describe('slot.move（docs/03 §2）', () => {
  it('默认 fail：目标被占用报 Conflict，details 带现有文本', () => {
    const { ctx, db } = seed();
    expect(() =>
      applyOps(
        ctx,
        [
          {
            op: 'slot.move',
            date: '2026-11-09',
            hour: 9,
            toDate: '2026-11-09',
            toHour: 10,
          },
        ],
        meta(),
      ),
    ).toThrowError(
      expect.objectContaining({ code: 'Conflict', details: { text: '写论文' } }),
    );
    expect(slots(db)).toEqual({ h9: '组会', h10: '写论文' });
  });

  it('overwrite：覆盖目标并删除源', () => {
    const { ctx, db } = seed();
    applyOps(
      ctx,
      [
        {
          op: 'slot.move',
          date: '2026-11-09',
          hour: 9,
          toDate: '2026-11-09',
          toHour: 10,
          onConflict: 'overwrite',
        },
      ],
      meta(),
    );
    expect(slots(db)).toEqual({ h9: undefined, h10: '组会' });
  });

  it('swap：交换两格', () => {
    const { ctx, db } = seed();
    applyOps(
      ctx,
      [
        {
          op: 'slot.move',
          date: '2026-11-09',
          hour: 9,
          toDate: '2026-11-09',
          toHour: 10,
          onConflict: 'swap',
        },
      ],
      meta(),
    );
    expect(slots(db)).toEqual({ h9: '写论文', h10: '组会' });
  });

  it('源不存在：NotFound', () => {
    const { ctx } = seed();
    let err: unknown;
    try {
      applyOps(
        ctx,
        [
          {
            op: 'slot.move',
            date: '2026-11-09',
            hour: 14,
            toDate: '2026-11-09',
            toHour: 15,
          },
        ],
        meta(),
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('NotFound');
  });

  it('源和目标相同：ValidationError', () => {
    const { ctx } = seed();
    let err: unknown;
    try {
      applyOps(
        ctx,
        [
          {
            op: 'slot.move',
            date: '2026-11-09',
            hour: 9,
            toDate: '2026-11-09',
            toHour: 9,
          },
        ],
        meta(),
      );
    } catch (e) {
      err = e;
    }
    expect((err as AppError).code).toBe('ValidationError');
  });

  it('跨天移动，目标为空', () => {
    const { ctx, db } = seed();
    applyOps(
      ctx,
      [{ op: 'slot.move', date: '2026-11-09', hour: 9, toDate: '2026-11-10', toHour: 9 }],
      meta(),
    );
    expect(getDayView(db, '2026-11-10').slots['9']).toBe('组会');
    expect(getDayView(db, '2026-11-09').slots['9']).toBeUndefined();
    // 可撤销回原状
    const changes = db
      .prepare('SELECT id FROM changes ORDER BY at DESC, rowid DESC LIMIT 1')
      .get() as {
      id: string;
    };
    undoChange(ctx, changes.id, { userId: USER_ID, role: 'owner' });
    expect(getDayView(db, '2026-11-09').slots['9']).toBe('组会');
    expect(getDayView(db, '2026-11-10').slots['9']).toBeUndefined();
  });
});
