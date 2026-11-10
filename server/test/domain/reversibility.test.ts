/**
 * Phase 1 测试 1（docs/10）：可逆性属性测试。
 * 对每一种 Op：随机初始状态 → applyOps → undoChange → 全表导出（忽略 updated_at）必须完全一致。
 * 另外随机生成 50 组多 Op 序列做同样检查。
 */

import { describe, expect, it } from 'vitest';
import type { Op } from '@serai-agenda/shared';
import { applyOps, type ApplyResult } from '../../src/domain/apply.js';
import type { AppError } from '../../src/errors.js';
import { undoChange } from '../../src/domain/undo.js';
import { dumpAll, makeCtx, meta, rng, USER_ID, type TestCtx } from '../util.js';

type World = {
  todoIds: string[];
  listIds: string[];
  readIds: string[];
  movieIds: string[];
  projectIds: string[];
  n: number;
};

const DATES = [
  '2026-11-08',
  '2026-11-09',
  '2026-11-10',
  '2026-11-11',
  '2026-11-30',
  '2026-12-01',
];
const MONTHS = ['2026-11', '2026-12'];
/** [Project-v4] 种子项目显式 id（create 预插 3 组 × 3 空行，直接供 project.item / item.remove 命中） */
const SEED_PID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const pick = <T>(r: () => number, arr: T[]): T => arr[Math.floor(r() * arr.length)]!;
const int = (r: () => number, lo: number, hi: number): number =>
  lo + Math.floor(r() * (hi - lo + 1));

function genOp(r: () => number, w: World): Op {
  w.n++;
  const txt = () => `事${w.n}`;
  const todoId = () => pick(r, w.todoIds);
  const hasTodo = w.todoIds.length > 0;
  const hasList = w.listIds.length > 0;
  const hasRead = w.readIds.length > 0;
  const hasMovie = w.movieIds.length > 0;
  const hasProj = w.projectIds.length > 0;

  const pool: Op[] = [
    { op: 'slot.set', date: pick(r, DATES), hour: int(r, 5, 24), text: txt() },
    { op: 'slot.set', date: pick(r, DATES), hour: int(r, 5, 24), text: '   ' }, // 空白 = 删除
    { op: 'slot.clear', date: pick(r, DATES), hour: int(r, 5, 24) },
    {
      op: 'slot.move',
      date: pick(r, DATES),
      hour: int(r, 5, 24),
      toDate: pick(r, DATES),
      toHour: int(r, 5, 24),
      onConflict: pick(r, ['fail', 'overwrite', 'swap'] as const),
    },
    { op: 'day.patch', date: pick(r, DATES), grid: `格子${w.n}`, mood: int(r, 0, 4) },
    { op: 'day.patch', date: pick(r, DATES), summary: `小结${w.n}`, weather: null },
    { op: 'month.patch', month: pick(r, MONTHS), rate: int(r, 0, 5), income: `${w.n}00` },
    {
      op: 'habit.patch',
      month: pick(r, MONTHS),
      idx: int(r, 0, 1), // 主靶种子槽位（idx2/3 的 0..3 放宽由 month-seed-habits 专项覆盖）
      name: `习惯${w.n}`,
    },
    {
      op: 'habit.check',
      month: pick(r, MONTHS),
      idx: int(r, 0, 1),
      day: int(r, 1, 28),
      checked: r() > 0.5,
    },
    { op: 'year.patch', year: 2026, planRate: int(r, 0, 5), notes: `点阵${w.n}` },
    // [MonthUx 需求⑤] 新 Op：满 4 张后 add 抛 ValidationError、delete 缺行抛 NotFound，
    // 均由 roundTrip 的「业务错误回滚 → 跳过」路径吸收
    { op: 'habit.add', month: pick(r, MONTHS), name: `习惯${w.n}` },
    { op: 'habit.delete', month: '2026-11', idx: 0 },
    {
      op: 'project.create',
      title: `项目${w.n}`,
      priority: pick(r, ['A', 'B', 'C'] as const),
    },
    { op: 'reading.add', year: 2026, title: `书${w.n}`, rate: int(r, 0, 5) },
    { op: 'movie.add', year: 2026, title: `片${w.n}` },
    {
      op: 'list.add',
      year: 2026,
      list: pick(r, ['wish', 'travel', 'shopping'] as const),
      text: txt(),
      city: pick(r, ['大阪', ' 京都 ', '']),
    },
    { op: 'todo.add', month: pick(r, MONTHS), text: txt(), done: r() > 0.5 },
  ];
  if (hasTodo) {
    pool.push(
      { op: 'todo.patch', id: todoId(), text: txt() },
      { op: 'todo.patch', id: todoId(), done: true },
      { op: 'todo.move', id: todoId(), after: r() > 0.5 ? null : todoId() },
      { op: 'todo.delete', id: todoId() },
    );
  }
  if (hasList) {
    const id = pick(r, w.listIds);
    pool.push(
      { op: 'list.patch', id, done: true },
      { op: 'list.move', id, after: null },
      { op: 'list.delete', id },
    );
  }
  if (hasRead) {
    const id = pick(r, w.readIds);
    pool.push(
      { op: 'reading.patch', id, title: txt(), note: `笔记${w.n}` },
      { op: 'reading.delete', id },
    );
  }
  if (hasMovie) {
    const id = pick(r, w.movieIds);
    pool.push({ op: 'movie.patch', id, rate: int(r, 0, 5) }, { op: 'movie.delete', id });
  }
  if (hasProj) {
    const id = pick(r, w.projectIds);
    pool.push(
      {
        op: 'project.patch',
        id,
        priority: pick(r, ['A', 'B', 'C'] as const),
        weekMask: int(r, 0, 127),
      },
      {
        op: 'project.item',
        projectId: id,
        grp: int(r, 0, 2),
        idx: int(r, 0, 2),
        text: txt(),
      },
      {
        op: 'project.item',
        projectId: id,
        grp: int(r, 0, 2),
        idx: int(r, 0, 2),
        done: true,
      },
      // [Project-v2 p1] 组模型新 Op 进随机池；[Project-v4] create 预插 3×3 实项，
      // 种子项目组 0..2 各有 idx 0..2 真实行供 project.item / item.remove 命中
      { op: 'project.item.add', projectId: id, grp: int(r, 0, 3), text: txt(), done: r() > 0.5 },
      { op: 'project.item.remove', projectId: id, grp: int(r, 0, 3), idx: int(r, 0, 4) },
      { op: 'project.group.add', projectId: id },
      { op: 'project.group', projectId: id, grp: int(r, 0, 4), title: `组${w.n}` },
      { op: 'project.delete', id },
      { op: 'project.hardDelete', id },
    );
  }
  return pick(r, pool);
}

/** 应用一批 Op（业务错误回滚则视为跳过），随后整批撤销，断言全表回到应用前 */
function roundTrip(t: TestCtx, w: World, ops: Op[]): boolean {
  const before = dumpAll(t.db);
  let res: ApplyResult;
  try {
    res = applyOps(t.ctx, ops, meta());
  } catch (e) {
    expect(e, `applyOps 应抛 AppError/ZodError`).toBeInstanceOf(Error);
    expect(dumpAll(t.db)).toEqual(before); // 失败必须整体回滚
    return false;
  }
  if (res.changeId === null) {
    expect(dumpAll(t.db)).toEqual(before); // noop：不产生任何变化
    return true;
  }
  // 收集新生成的 id 进世界
  for (const op of ops) {
    if ('id' in op && op.id) {
      switch (op.op) {
        case 'todo.add':
          w.todoIds.push(op.id);
          break;
        case 'list.add':
          w.listIds.push(op.id);
          break;
        case 'reading.add':
          w.readIds.push(op.id);
          break;
        case 'movie.add':
          w.movieIds.push(op.id);
          break;
        case 'project.create':
          w.projectIds.push(op.id);
          break;
      }
    }
  }
  undoChange(t.ctx, res.changeId, { userId: USER_ID, role: 'owner' });
  expect(dumpAll(t.db), `undo 后应回到原状态（ops=${JSON.stringify(ops)}）`).toEqual(
    before,
  );
  return true;
}

function seeded(): { t: TestCtx; w: World } {
  const t = makeCtx();
  const w: World = {
    todoIds: [],
    listIds: [],
    readIds: [],
    movieIds: [],
    projectIds: [],
    n: 0,
  };
  roundTrip(t, w, [
    { op: 'slot.set', date: '2026-11-09', hour: 9, text: '组会：汇报本周进度' },
    { op: 'slot.set', date: '2026-11-10', hour: 15, text: '和导师开会' },
    {
      op: 'day.patch',
      date: '2026-11-09',
      grid: '今天重点：Section 3',
      mood: 2,
      weather: 1,
    },
    { op: 'month.patch', month: '2026-11', rate: 3, income: '12000', expense: '4500' },
  ]);
  for (const ops of [
    [{ op: 'todo.add', month: '2026-11', text: '买打印纸' }],
    [{ op: 'todo.add', month: '2026-11', text: '交房租', done: true }],
    [
      {
        op: 'list.add',
        year: 2026,
        list: 'travel',
        city: ' 大阪',
        text: '吃寿司',
        done: true,
      },
    ],
    [{ op: 'reading.add', year: 2026, title: '沙丘', author: '赫伯特', rate: 5 }],
    [{ op: 'movie.add', year: 2026, title: '沙丘2', rate: 4 }],
    // [Project-v4] create 预插 3 组 × 3 条：显式 id 进世界即可（无需预 add）
    [{ op: 'project.create', id: SEED_PID, title: '论文投稿', priority: 'A', date: '2026-11-20' }],
  ] as Op[][]) {
    applyOps(t.ctx, ops, meta());
    for (const op of ops) {
      if ('id' in op && op.id) {
        if (op.op === 'todo.add') w.todoIds.push(op.id);
        if (op.op === 'list.add') w.listIds.push(op.id);
        if (op.op === 'reading.add') w.readIds.push(op.id);
        if (op.op === 'movie.add') w.movieIds.push(op.id);
        if (op.op === 'project.create') w.projectIds.push(op.id);
      }
    }
  }
  applyOps(
    t.ctx,
    [{ op: 'habit.patch', month: '2026-11', idx: 0, name: '健身' }],
    meta(),
  );
  applyOps(
    t.ctx,
    [{ op: 'habit.check', month: '2026-11', idx: 0, day: 3, checked: true }],
    meta(),
  );
  return { t, w };
}

describe('可逆性属性测试（docs/10 Phase 1 #1）', () => {
  it('每一种 Op：随机生成 → 应用 → 撤销 → 全表一致', () => {
    const r = rng(20261109);
    let applied = 0;
    for (let i = 0; i < 400; i++) {
      const { t, w } = seeded();
      const op = genOp(r, w);
      if (roundTrip(t, w, [op])) applied++;
    }
    expect(applied).toBeGreaterThan(200); // 大多数生成应成功应用
  });

  it('50 组多 Op 随机序列：整批应用 → 整批撤销 → 全表一致', () => {
    const r = rng(987654321);
    let applied = 0;
    for (let i = 0; i < 50; i++) {
      const { t, w } = seeded();
      const len = int(r, 2, 6);
      const ops: Op[] = [];
      for (let j = 0; j < len; j++) ops.push(genOp(r, w));
      if (roundTrip(t, w, ops)) applied++;
    }
    expect(applied).toBeGreaterThanOrEqual(30);
  });

  it('失败的事务不留下部分写入', () => {
    const { t, w } = seeded();
    const before = dumpAll(t.db);
    const bad = w.todoIds[0];
    const badId = bad ? `${bad.slice(0, -1)}0` : '00000000-0000-4000-8000-000000000000';
    let err: unknown;
    try {
      applyOps(
        t.ctx,
        [
          { op: 'slot.set', date: '2026-11-12', hour: 8, text: '新格' },
          { op: 'todo.delete', id: badId },
        ],
        meta(),
      );
    } catch (e) {
      err = e;
    }
    expect((err as AppError).code).toBe('NotFound');
    expect(dumpAll(t.db)).toEqual(before);
  });
});
