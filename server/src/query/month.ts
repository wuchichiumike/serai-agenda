/**
 * 月视图查询（docs/04 §3）。
 * [MonthUx 需求①] 读取月视图前由路由层调 seedMonthOnRead 幂等物化：
 * months 行不存在则建行，并把该月 todos 补到 TODO_SEED_MIN 条真实空行；
 * months 行已存在 = 已物化，之后不再补种（todo.delete 删行尊重用户删除）。
 * [MonthUx 需求⑤] habits 返回真实行数组（最多 4 张，允许 idx 空洞）；
 * 无真实行时合成 1 张 idx0 默认卡。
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
 * （uuid、position 接续现有最大值、updated_at=now）；行已存在 → 零写入。
 * 因此重复 GET 不重复种，todo.delete 之后也不自动补种。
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
  // [MonthUx 需求⑤] 预设 1 张：仅当无真实行时合成 idx0 默认卡（不写库）
  if (habits.length === 0) habits.push({ month, idx: 0, name: '', checked: [] });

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
