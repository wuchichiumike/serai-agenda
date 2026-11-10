/**
 * G1 / P1-2（sol-A 审计 Y4）：todo.patch 跨月移动只发布目标月 scope，
 * 源月份订阅者收不到失效通知（撤销同）。
 * 修复语义：对有效变化键分别按写前/写后行计算 scope 并去重；
 * 新增、删除允许其中一侧行不存在（scopesOfKey 对缺 row 的行内字段返回 []）。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { makeCtx, meta, USER_ID } from '../util.js';

function todoId(t: ReturnType<typeof makeCtx>): string {
  const r = applyOps(t.ctx, [{ op: 'todo.add', month: '2026-10', text: '跨月任务' }], meta());
  return Object.values(r.created)[0]!;
}

describe('P1-2 todo 跨月 scope 双侧', () => {
  it('正向跨月移动：scopes 同时含源月与目标月', () => {
    const t = makeCtx();
    const id = todoId(t);
    const r = applyOps(
      t.ctx,
      [{ op: 'todo.patch', id, month: '2026-11' }],
      meta(),
    );
    expect(r.noop).toBe(false);
    expect(new Set(r.scopes)).toEqual(new Set(['month:2026-10', 'month:2026-11']));
    const row = t.db
      .prepare('SELECT scopes FROM changes WHERE id = ?')
      .get(r.changeId!) as { scopes: string };
    expect(new Set(JSON.parse(row.scopes) as string[])).toEqual(
      new Set(['month:2026-10', 'month:2026-11']),
    );
  });

  it('撤销跨月移动：undo change 的 scopes 同样双侧', () => {
    const t = makeCtx();
    const id = todoId(t);
    const move = applyOps(t.ctx, [{ op: 'todo.patch', id, month: '2026-11' }], meta());
    const u = undoChange(t.ctx, move.changeId!, { userId: USER_ID, role: 'owner' });
    expect(new Set(u.scopes)).toEqual(new Set(['month:2026-10', 'month:2026-11']));
  });

  it('非跨月修改：scope 只含所在月（不重复）', () => {
    const t = makeCtx();
    const id = todoId(t);
    const r = applyOps(t.ctx, [{ op: 'todo.patch', id, text: '改名' }], meta());
    expect(r.scopes).toEqual(['month:2026-10']);
  });

  it('新增/删除单侧场景：todo.add 只发布目标月；todo.delete 只发布源月', () => {
    const t = makeCtx();
    const add = applyOps(
      t.ctx,
      [{ op: 'todo.add', month: '2026-12', text: '新任务' }],
      meta(),
    );
    expect(add.scopes).toEqual(['month:2026-12']);
    const del = applyOps(
      t.ctx,
      [{ op: 'todo.delete', id: Object.values(add.created)[0]! }],
      meta(),
    );
    expect(del.scopes).toEqual(['month:2026-12']);
  });

  it('撤销新增（删回）：undo scopes 含目标月', () => {
    const t = makeCtx();
    const add = applyOps(
      t.ctx,
      [{ op: 'todo.add', month: '2026-12', text: '新任务' }],
      meta(),
    );
    const u = undoChange(t.ctx, add.changeId!, { userId: USER_ID, role: 'owner' });
    expect(u.scopes).toContain('month:2026-12');
  });
});
