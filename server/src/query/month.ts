/**
 * 月视图查询（docs/04 §3）。
 */

import type { DatabaseSync } from 'node:sqlite';
import {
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
  const habits: [Habit, Habit] = [0, 1].map((i) => {
    const r = habitRows.find((x) => x.idx === i);
    let checked: number[] = [];
    try {
      checked = JSON.parse(r?.checked ?? '[]') as number[];
    } catch {
      checked = [];
    }
    return {
      month,
      idx: i as 0 | 1,
      name: r?.name ?? '',
      checked: [...new Set(checked)].sort((a, b) => a - b),
    };
  }) as [Habit, Habit];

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
