/**
 * Phase 1 测试 1/4 补强（docs/10，captain 指定场景）：
 * restoreRow 必须用 UPSERT 而不是 INSERT OR REPLACE——后者会因
 * project_items 的 ON DELETE CASCADE 把项目 15 条圆点条目连带删光。
 * 这里针对「含 project_items 的项目」逐一验证撤销后条目完整。
 */

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { dumpAll, makeCtx, meta, USER_ID, type TestCtx } from '../util.js';

function createProject(t: TestCtx, title = '论文投稿'): string {
  const r = applyOps(t.ctx, [{ op: 'project.create', title }], meta());
  return Object.values(r.created)[0]!;
}

/**
 * 给 15 个圆点（3 组 × 5）逐条写入文本，每条一个 change，返回 changeId 序列。
 * [Project-v4] create 预插 3×3；每组第 1~3 条走 project.item 写入、第 4/5 条 item.add 追加
 * （老语义「15 行」保持）。
 */
function fillItems(t: TestCtx, pid: string): string[] {
  const changeIds: string[] = [];
  for (let g = 0; g < 3; g++) {
    for (let i = 0; i < 5; i++) {
      const r = applyOps(
        t.ctx,
        i < 3
          ? [
              {
                op: 'project.item',
                projectId: pid,
                grp: g,
                idx: i,
                text: `条目${g}${i}`,
              },
            ]
          : [
              {
                op: 'project.item.add',
                projectId: pid,
                grp: g,
                text: `条目${g}${i}`,
              },
            ],
        meta(),
      );
      changeIds.push(r.changeId!);
    }
  }
  return changeIds;
}

function itemsOf(t: TestCtx, pid: string) {
  return t.db
    .prepare(
      'SELECT grp, idx, text, done FROM project_items WHERE project_id = ? ORDER BY grp, idx',
    )
    .all(pid) as { grp: number; idx: number; text: string; done: number }[];
}

describe('undo 不得级联删除 project_items（docs/02 FK 陷阱）', () => {
  it('project.patch 撤销后：15 条条目完整、文本无损、priority 还原', () => {
    const t = makeCtx();
    const pid = createProject(t);
    fillItems(t, pid);
    const snapshot = itemsOf(t, pid);
    expect(snapshot).toHaveLength(15);

    const patch = applyOps(
      t.ctx,
      [{ op: 'project.patch', id: pid, priority: 'A', goals: '投 CVPR' }],
      meta(),
    );
    undoChange(t.ctx, patch.changeId!, { userId: USER_ID, role: 'owner' });

    expect(itemsOf(t, pid)).toEqual(snapshot); // 15 条一行不少、文本原样
    const proj = t.db
      .prepare('SELECT priority, goals FROM projects WHERE id = ?')
      .get(pid) as { priority: string; goals: string };
    expect(proj.priority).toBe('B');
    expect(proj.goals).toBe('');
  });

  it('project.delete（软删）撤销后：deleted_at 还原、15 条条目无损', () => {
    const t = makeCtx();
    const pid = createProject(t);
    fillItems(t, pid);
    const snapshot = itemsOf(t, pid);

    const del = applyOps(t.ctx, [{ op: 'project.delete', id: pid }], meta());
    // docs/02：项目为软删（deleted_at），条目行保持不动
    const row = t.db
      .prepare('SELECT deleted_at FROM projects WHERE id = ?')
      .get(pid) as { deleted_at: number | null };
    expect(row.deleted_at).not.toBeNull();
    expect(itemsOf(t, pid)).toEqual(snapshot);

    undoChange(t.ctx, del.changeId!, { userId: USER_ID, role: 'owner' });
    const after = t.db
      .prepare('SELECT deleted_at FROM projects WHERE id = ?')
      .get(pid) as { deleted_at: number | null };
    expect(after.deleted_at).toBeNull();
    expect(itemsOf(t, pid)).toEqual(snapshot);
  });

  it('批量（create+15 item+patch，批内临时 id 引用）整批撤销：全表回到批次之前', () => {
    const t = makeCtx();
    const before = dumpAll(t.db);
    const pid = randomUUID();
    const r = applyOps(
      t.ctx,
      [
        { op: 'project.create', id: pid, title: '新项目' },
        // [Project-v4] create 预插 3×3 → 每组前 3 条 project.item、后 2 条 item.add
        ...Array.from({ length: 15 }, (_, n) =>
          n % 5 < 3
            ? ({
                op: 'project.item' as const,
                projectId: pid,
                grp: Math.floor(n / 5),
                idx: n % 5,
                text: `x${n}`,
              })
            : ({
                op: 'project.item.add' as const,
                projectId: pid,
                grp: Math.floor(n / 5),
                text: `x${n}`,
              }),
        ),
        { op: 'project.patch', id: pid, priority: 'A' as const },
      ],
      meta(),
    );
    expect(itemsOf(t, pid)).toHaveLength(15);
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(before);
  });

  it('create→15 item→patch→delete 顺序应用后逆序撤销：全表回到最初', () => {
    const t = makeCtx();
    const before = dumpAll(t.db);
    const create = applyOps(
      t.ctx,
      [{ op: 'project.create', title: 'P' }],
      meta(),
    );
    const pid = Object.values(create.created)[0]!;
    const itemChanges = fillItems(t, pid);
    const patch = applyOps(
      t.ctx,
      [{ op: 'project.patch', id: pid, weekMask: 0b1111110 }],
      meta(),
    );
    const del = applyOps(t.ctx, [{ op: 'project.delete', id: pid }], meta());

    const all = [create, ...itemChanges.map((changeId) => changeId), patch, del].map(
      (x) => (typeof x === 'string' ? x : x.changeId!),
    );
    for (const changeId of all.reverse()) {
      undoChange(t.ctx, changeId, { userId: USER_ID, role: 'owner' });
    }
    expect(dumpAll(t.db)).toEqual(before);
  });
});
