/**
 * Phase 1 测试 5（docs/10）：position 计算与重排（docs/03 §5）。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { getMonthView } from '../../src/query/month.js';
import { makeCtx, meta, USER_ID } from '../util.js';

describe('positionAfter（docs/03 §5）', () => {
  it('连续 60 次插入到同一位置（after 同一个 id），重排后顺序依然正确', () => {
    const { ctx, db } = makeCtx();
    const base = applyOps(
      ctx,
      [{ op: 'todo.add', month: '2026-11', text: '基准' }],
      meta(),
    );
    const baseId = Object.values(base.created)[0]!;

    const ids: string[] = [];
    for (let i = 1; i <= 60; i++) {
      const r = applyOps(
        ctx,
        [{ op: 'todo.add', month: '2026-11', text: `T${i}`, after: baseId }],
        meta(),
      );
      ids.push(Object.values(r.created)[0]!);
    }
    const todos = getMonthView(db, '2026-11').todos;
    // 每次都插在基准之后 → 最新插入紧跟基准
    expect(todos[0]!.text).toBe('基准');
    // 全部 id 一致（顺序 = 逆序插入）
    expect(todos.map((t) => t.id)).toEqual([baseId, ...[...ids].reverse()]);
    // 重排发生过：position 唯一且间距正常
    const positions = todos.map((t) => t.position);
    expect(new Set(positions).size).toBe(positions.length);
  });

  it('after=null 置顶；缺省追加末尾', () => {
    const { ctx, db } = makeCtx();
    const a = applyOps(ctx, [{ op: 'todo.add', month: '2026-11', text: 'A' }], meta());
    const b = applyOps(ctx, [{ op: 'todo.add', month: '2026-11', text: 'B' }], meta());
    const c = applyOps(
      ctx,
      [{ op: 'todo.add', month: '2026-11', text: 'C', after: null }],
      meta(),
    );
    const ids = (n: number) => getMonthView(db, '2026-11').todos[n]!.id;
    expect(ids(0)).toBe(Object.values(c.created)[0]);
    expect(ids(1)).toBe(Object.values(a.created)[0]);
    expect(ids(2)).toBe(Object.values(b.created)[0]);
  });

  it('todo.move：移到指定条目之后', () => {
    const { ctx, db } = makeCtx();
    const a = applyOps(ctx, [{ op: 'todo.add', month: '2026-11', text: 'A' }], meta());
    applyOps(ctx, [{ op: 'todo.add', month: '2026-11', text: 'B' }], meta());
    const c = applyOps(ctx, [{ op: 'todo.add', month: '2026-11', text: 'C' }], meta());
    const id = (r: { created: Record<string, string> }) => Object.values(r.created)[0]!;
    applyOps(ctx, [{ op: 'todo.move', id: id(a), after: id(c) }], meta());
    expect(getMonthView(db, '2026-11').todos.map((t) => t.text)).toEqual(['B', 'C', 'A']);
    // move 可撤销：恢复原顺序
    const ch = db
      .prepare('SELECT id FROM changes ORDER BY at DESC, rowid DESC LIMIT 1')
      .get() as { id: string };
    undoChange(ctx, ch.id, { userId: USER_ID, role: 'owner' });
    expect(getMonthView(db, '2026-11').todos.map((t) => t.text)).toEqual(['A', 'B', 'C']);
  });
});
