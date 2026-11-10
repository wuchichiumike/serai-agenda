/**
 * G1 / P0-1（sol-A Y1）：applyOps 同批多个 add 的 touches 预收集与执行时坐标脱节。
 * 场景：同一批内第 2 个及后续 project.item.add / project.group.add 的新行键
 * 在整批执行前预收集（nextIdx/nextGrp 未随前一个 Op 的写入前进），
 * 新行不进写前快照 / after_fp → 撤销漏删该新行。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { makeCtx, meta, USER_ID, dumpAll } from '../util.js';

function createProject(t: ReturnType<typeof makeCtx>, title = '论文投稿'): string {
  const r = applyOps(t.ctx, [{ op: 'project.create', title }], meta());
  return Object.values(r.created)[0]!;
}

function itemsOf(db: ReturnType<typeof makeCtx>['db'], pid: string) {
  return db
    .prepare('SELECT grp, idx, text FROM project_items WHERE project_id = ? ORDER BY grp, idx')
    .all(pid) as { grp: number; idx: number; text: string }[];
}

function groupsOf(db: ReturnType<typeof makeCtx>['db'], pid: string) {
  return db
    .prepare('SELECT grp FROM project_groups WHERE project_id = ? ORDER BY grp')
    .all(pid) as { grp: number }[];
}

describe('P0-1 同批多 add 的快照缺口', () => {
  it('同批两个 item.add：两条新行都进快照，撤销后全部删除', () => {
    const t = makeCtx();
    const pid = createProject(t);
    const baseline = dumpAll(t.db);

    const r = applyOps(
      t.ctx,
      [
        { op: 'project.item.add', projectId: pid, grp: 0, text: '新行1' },
        { op: 'project.item.add', projectId: pid, grp: 0, text: '新行2' },
      ],
      meta(),
    );
    expect(r.noop).toBe(false);
    // 两行都写入：create 预插 3×3，追加落在 idx 3、4
    const after = itemsOf(t.db, pid);
    expect(after.filter((i) => i.grp === 0).map((i) => i.idx)).toEqual([0, 1, 2, 3, 4]);

    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    // 撤销后必须回到基线（两条新行都删除；缺陷：idx=4 漏删残留）
    expect(dumpAll(t.db)).toEqual(baseline);
  });

  it('同批两个 group.add：两条组行都进快照，撤销后全部删除', () => {
    const t = makeCtx();
    const pid = createProject(t);
    const baseline = dumpAll(t.db);

    const r = applyOps(
      t.ctx,
      [
        { op: 'project.group.add', projectId: pid },
        { op: 'project.group.add', projectId: pid },
      ],
      meta(),
    );
    expect(r.noop).toBe(false);
    expect(groupsOf(t.db, pid).map((g) => g.grp)).toEqual([0, 1, 2, 3, 4]);

    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(baseline);
  });

  it('混合批（item.add + item 写入 + group.add）整批撤销回到基线', () => {
    const t = makeCtx();
    const pid = createProject(t);
    const baseline = dumpAll(t.db);

    const r = applyOps(
      t.ctx,
      [
        { op: 'project.item.add', projectId: pid, grp: 1, text: 'A1' },
        { op: 'project.item.add', projectId: pid, grp: 1, text: 'A2' },
        { op: 'project.item', projectId: pid, grp: 2, idx: 2, text: '改旧行' },
        { op: 'project.group.add', projectId: pid },
      ],
      meta(),
    );
    expect(r.noop).toBe(false);
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(baseline);
  });

  it('后续修改与撤销交互：同批双 add 撤销后，二次 add 触发冲突检测覆盖全部新行', () => {
    const t = makeCtx();
    const pid = createProject(t);
    const r = applyOps(
      t.ctx,
      [
        { op: 'project.item.add', projectId: pid, grp: 0, text: 'X' },
        { op: 'project.item.add', projectId: pid, grp: 0, text: 'Y' },
      ],
      meta(),
    );
    // 后续单独改第 2 条新行 → 撤销原批次应检出冲突（after_fp 必须含第二行键）
    applyOps(
      t.ctx,
      [{ op: 'project.item', projectId: pid, grp: 0, idx: 4, text: 'Z' }],
      meta(),
    );
    expect(() =>
      undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' }),
    ).toThrowError(expect.objectContaining({ code: 'UndoConflict' }));
  });
});
