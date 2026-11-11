/**
 * 月视图查询（docs/04 §3）。
 * [MonthUx 需求①] 读取月视图前由路由层调 seedMonthOnRead 幂等物化：
 * months 行不存在则建行，并把该月 todos 补到 TODO_SEED_MIN 条真实空行；
 * months 行已存在 = 已物化，之后不再补种（todo.delete 删行尊重用户删除）。
 * [MonthUx 需求⑤] habits 返回真实行数组（最多 4 张，允许 idx 空洞）；
 * [MonthUx-fixR1] 默认 1 张 = 读取物化时种入的 idx0 真实行，读取层零合成。
 */

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  TODO_SEED_MIN,
  monthGridRange as sharedGridRange,
  isValidMonth,
  type Habit,
  type MonthView,
  type Todo,
} from '@serai-agenda/shared';
import { AppError } from '../errors.js';
import { getDayBriefs } from './day.js';

export function monthGridRange(month: string): { from: string; to: string } {
  const r = sharedGridRange(month);
  if (!r) throw new AppError('ValidationError', '月份非法');
  return { from: r.from, to: r.to };
}

/**
 * 读取时物化（docs/03 §2 [MonthUx]）：months 行是「已物化」标记——
 * 行不存在 → 建行 + 该月 todos 补到 TODO_SEED_MIN 条空 text 真实行
 * （uuid、position 接续现有最大值、updated_at=now）+ habits 补 1 条 idx0 默认行
 * （[MonthUx-fixR1] 默认习惯卡实条化：name 空、checked=[]；此前是读取层虚拟合成，
 * 与 planHabitAdd 按真实行算 max 互踩——habit.add 的新卡落 idx0 顶掉虚拟默认，
 * 用户点「新增」后仍只见 1 张）。行已存在 → 零写入。
 * 因此重复 GET 不重复种，todo.delete / habit.delete 之后也不自动补种。
 * 不写 changes、不发 SSE：这是视图物化，不是用户编辑。
 */
export function seedMonthOnRead(db: DatabaseSync, month: string, now: number): void {
  if (!isValidMonth(month)) throw new AppError('ValidationError', '月份非法');
  const exists = db.prepare('SELECT 1 FROM months WHERE month = ?').get(month);
  if (exists) return;
  db.prepare(
    `INSERT INTO months(month, rate, income, expense, balance, saving, updated_at)
     VALUES (?, 0, '', '', '', '', ?)`,
  ).run(month, now);
  // [MonthUx-fixR1] 默认习惯卡真实行（months 行守卫已保证只种一次；OR IGNORE 双保险）
  db.prepare(
    `INSERT OR IGNORE INTO habits(month, idx, name, checked, updated_at)
     VALUES (?, 0, '', '[]', ?)`,
  ).run(month, now);
  const agg = db
    .prepare(
      'SELECT COUNT(*) AS c, COALESCE(MAX(position), 0) AS maxPos FROM todos WHERE month = ?',
    )
    .get(month) as { c: number; maxPos: number };
  const need = TODO_SEED_MIN - agg.c;
  if (need <= 0) return;
  const ins = db.prepare(
    'INSERT INTO todos(id, month, text, done, position, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
  );
  for (let i = 0; i < need; i++)
    ins.run(randomUUID(), month, '', agg.maxPos + 1 + i, now);
}

export function getMonthView(db: DatabaseSync, month: string): MonthView {
  if (!isValidMonth(month)) throw new AppError('ValidationError', '月份非法');
  const m = db
    .prepare('SELECT rate, income, expense, balance, saving FROM months WHERE month = ?')
    .get(month) as
    | { rate: number; income: string; expense: string; balance: string; saving: string }
    | undefined;

  const todos = db
    .prepare(
      'SELECT id, month, text, done, position FROM todos WHERE month = ? ORDER BY position ASC',
    )
    .all(month) as (Omit<Todo, 'done'> & { done: number })[];

  const habitRows = db
    .prepare(
      'SELECT month, idx, name, checked FROM habits WHERE month = ? ORDER BY idx ASC',
    )
    .all(month) as { month: string; idx: number; name: string; checked: string }[];
  const habits: Habit[] = habitRows.map((r) => {
    let checked: number[] = [];
    try {
      checked = JSON.parse(r.checked) as number[];
    } catch {
      checked = [];
    }
    return {
      month,
      idx: r.idx,
      name: r.name,
      checked: [...new Set(checked)].sort((a, b) => a - b),
    };
  });
  // [MonthUx-fixR1] 读取层不再虚拟合成默认卡：habits 一律真实行
  // （默认卡由 seedMonthOnRead 物化 + 迁移 011 回填；全删后视图 0 张，尊重用户删除）

  const grid = sharedGridRange(month)!;
  const days = getDayBriefs(db, grid.from, grid.to);

  return {
    month,
    rate: m?.rate ?? 0,
    money: {
      income: m?.income ?? '',
      expense: m?.expense ?? '',
      balance: m?.balance ?? '',
      saving: m?.saving ?? '',
    },
    todos: todos.map((t) => ({ ...t, done: t.done === 1 })),
    habits,
    days,
  };
}
