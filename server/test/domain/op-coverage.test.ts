/**
 * Phase 1 测试 1 补强（docs/10）：确定性覆盖全部 32 种 Op 的「应用 → 撤销 → 全表一致」。
 * 随机属性测试（reversibility.test.ts）按概率抽 Op，本文件保证每一种 Op 都被逐一验证，
 * 并断言覆盖集合 === 注册表全部 key，防止未来新增 Op 漏测。
 */

import { describe, expect, it } from 'vitest';
import type { Op } from '@serai-agenda/shared';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { handlers } from '../../src/domain/ops/index.js';
import { dumpAll, makeCtx, meta, USER_ID, type TestCtx } from '../util.js';

const D = '2026-11-09';
const M = '2026-11';
const Y = 2026;

type Case = {
  op: Op['op'];
  /** 前置数据（各自独立成 change，不参与本用例的撤销）；返回新实体 id */
  seed?: (t: TestCtx) => string;
  /** 被测 Op（可用 seed 返回的 id） */
  make: (id: string) => Op;
};

const cases: Case[] = [
  { op: 'slot.set', make: () => ({ op: 'slot.set', date: D, hour: 9, text: '开会' }) },
  {
    op: 'slot.clear',
    seed: (t) => {
      applyOps(t.ctx, [{ op: 'slot.set', date: D, hour: 9, text: '开会' }], meta());
      return '';
    },
    make: () => ({ op: 'slot.clear', date: D, hour: 9 }),
  },
  {
    op: 'slot.move',
    seed: (t) => {
      applyOps(t.ctx, [{ op: 'slot.set', date: D, hour: 9, text: '开会' }], meta());
      return '';
    },
    make: () => ({
      op: 'slot.move',
      date: D,
      hour: 9,
      toDate: D,
      toHour: 20,
      onConflict: 'fail',
    }),
  },
  { op: 'day.patch', make: () => ({ op: 'day.patch', date: D, grid: '重点' }) },
  { op: 'month.patch', make: () => ({ op: 'month.patch', month: M, rate: 3 }) },
  {
    op: 'todo.add',
    make: () => ({ op: 'todo.add', month: M, text: '买纸' }),
  },
  {
    op: 'todo.patch',
    seed: (t) =>
      Object.values(applyOps(t.ctx, [{ op: 'todo.add', month: M, text: 'A' }], meta()).created)[0]!,
    make: (id) => ({ op: 'todo.patch', id, done: true }),
  },
  {
    op: 'todo.delete',
    seed: (t) =>
      Object.values(applyOps(t.ctx, [{ op: 'todo.add', month: M, text: 'A' }], meta()).created)[0]!,
    make: (id) => ({ op: 'todo.delete', id }),
  },
  {
    op: 'todo.move',
    seed: (t) => {
      applyOps(t.ctx, [{ op: 'todo.add', month: M, text: 'A' }], meta());
      return Object.values(applyOps(t.ctx, [{ op: 'todo.add', month: M, text: 'B' }], meta()).created)[0]!;
    },
    // B 从末尾移到最前（position 改变 → 非 noop）
    make: (idB) => ({ op: 'todo.move', id: idB, after: null }),
  },
  {
    op: 'habit.patch',
    make: () => ({ op: 'habit.patch', month: M, idx: 0, name: '健身' }),
  },
  {
    op: 'habit.check',
    seed: (t) => {
      applyOps(
        t.ctx,
        [{ op: 'habit.patch', month: M, idx: 0, name: '健身' }],
        meta(),
      );
      return '';
    },
    make: () => ({ op: 'habit.check', month: M, idx: 0, day: 5, checked: true }),
  },
  { op: 'year.patch', make: () => ({ op: 'year.patch', year: Y, notes: '点阵' }) },
  {
    op: 'list.add',
    make: () => ({ op: 'list.add', year: Y, list: 'wish', text: '买相机' }),
  },
  {
    op: 'list.patch',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'list.add', year: Y, list: 'wish', text: 'A' }], meta())
          .created,
      )[0]!,
    make: (id) => ({ op: 'list.patch', id, done: true }),
  },
  {
    op: 'list.delete',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'list.add', year: Y, list: 'travel', text: 'A' }], meta())
          .created,
      )[0]!,
    make: (id) => ({ op: 'list.delete', id }),
  },
  {
    op: 'list.move',
    seed: (t) => {
      applyOps(t.ctx, [{ op: 'list.add', year: Y, list: 'wish', text: 'A' }], meta());
      return Object.values(
        applyOps(t.ctx, [{ op: 'list.add', year: Y, list: 'wish', text: 'B' }], meta())
          .created,
      )[0]!;
    },
    make: (idB) => ({ op: 'list.move', id: idB, after: null }),
  },
  {
    op: 'reading.add',
    make: () => ({ op: 'reading.add', year: Y, title: '沙丘' }),
  },
  {
    op: 'reading.patch',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'reading.add', year: Y, title: 'A' }], meta()).created,
      )[0]!,
    make: (id) => ({ op: 'reading.patch', id, rate: 4 }),
  },
  {
    op: 'reading.delete',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'reading.add', year: Y, title: 'A' }], meta()).created,
      )[0]!,
    make: (id) => ({ op: 'reading.delete', id }),
  },
  { op: 'movie.add', make: () => ({ op: 'movie.add', year: Y, title: '沙丘2' }) },
  {
    op: 'movie.patch',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'movie.add', year: Y, title: 'A' }], meta()).created,
      )[0]!,
    make: (id) => ({ op: 'movie.patch', id, rate: 3 }),
  },
  {
    op: 'movie.delete',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'movie.add', year: Y, title: 'A' }], meta()).created,
      )[0]!,
    make: (id) => ({ op: 'movie.delete', id }),
  },
  { op: 'project.create', make: () => ({ op: 'project.create', title: '论文投稿' }) },
  {
    op: 'project.patch',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta()).created,
      )[0]!,
    make: (id) => ({ op: 'project.patch', id, priority: 'A' }),
  },
  {
    op: 'project.delete',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta()).created,
      )[0]!,
    make: (id) => ({ op: 'project.delete', id }),
  },
  {
    // [Project-redesign p2] 归档 = 软删；unarchive 清 deleted_at（先建 + 删，再恢复）
    op: 'project.unarchive',
    seed: (t) => {
      const id = Object.values(
        applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta()).created,
      )[0]!;
      applyOps(t.ctx, [{ op: 'project.delete', id }], meta());
      return id;
    },
    make: (id) => ({ op: 'project.unarchive', id }),
  },
  {
    // [Project-v3] create 不再预插条目行 → 先 item.add 种一行，project.item 才有目标行
    op: 'project.item',
    seed: (t) => {
      const pid = Object.values(
        applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta()).created,
      )[0]!;
      applyOps(t.ctx, [{ op: 'project.item.add', projectId: pid, grp: 1, text: '种子' }], meta());
      return pid;
    },
    make: (pid) => ({ op: 'project.item', projectId: pid, grp: 1, idx: 0, text: '跑实验' }),
  },
  {
    // [Project-v2 p1] 真删除：物理删 + 级联子行，撤销整案还原
    op: 'project.hardDelete',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta()).created,
      )[0]!,
    make: (pid) => ({ op: 'project.hardDelete', id: pid }),
  },
  {
    op: 'project.item.add',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta()).created,
      )[0]!,
    make: (pid) => ({ op: 'project.item.add', projectId: pid, grp: 0, text: '新条目' }),
  },
  {
    // [Project-v3] 组内先 add 两行，remove 才有目标行
    op: 'project.item.remove',
    seed: (t) => {
      const pid = Object.values(
        applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta()).created,
      )[0]!;
      applyOps(
        t.ctx,
        [
          { op: 'project.item.add', projectId: pid, grp: 0, text: '甲' },
          { op: 'project.item.add', projectId: pid, grp: 0, text: '乙' },
        ],
        meta(),
      );
      return pid;
    },
    make: (pid) => ({ op: 'project.item.remove', projectId: pid, grp: 0, idx: 1 }),
  },
  {
    op: 'project.group.add',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta()).created,
      )[0]!,
    make: (pid) => ({ op: 'project.group.add', projectId: pid }),
  },
  {
    op: 'project.group',
    seed: (t) =>
      Object.values(
        applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta()).created,
      )[0]!,
    make: (pid) => ({ op: 'project.group', projectId: pid, grp: 0, title: '任务分解' }),
  },
];

describe('全部 32 种 Op 的确定性可逆覆盖（docs/10 Phase 1 #1 补强）', () => {
  it('用例集合恰好覆盖注册表的全部 Op 类型', () => {
    const covered = new Set(cases.map((c) => c.op));
    const registry = new Set(Object.keys(handlers));
    expect([...registry].filter((k) => !covered.has(k as Op['op']))).toEqual([]);
    expect(covered.size).toBe(32);
  });

  for (const c of cases) {
    it(`${c.op}：应用 → 撤销 → 全表一致`, () => {
      const t = makeCtx();
      const seedId = c.seed ? c.seed(t) : '';
      const before = dumpAll(t.db);
      const r = applyOps(t.ctx, [c.make(seedId)], meta());
      expect(r.changeId, `${c.op} 应为非 noop 写入`).not.toBeNull();
      undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
      expect(dumpAll(t.db), `${c.op} 撤销后应回到原状`).toEqual(before);
    });
  }
});
