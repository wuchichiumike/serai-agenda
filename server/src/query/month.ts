/**
 * 月视图查询（docs/04 §3）。
 * [MonthUx 需求①] 读取月视图前由路由层调 seedMonthOnRead 幂等物化：
 * 未标记月份建 months 行 + 补种真实空行；seeded_months 标记后不再补种
 * （[MonthUx-fixR3] 标记独立表，不用 months 业务行承载）。
 * [MonthUx 需求⑤] habits 返回真实行数组（最多 4 张，允许 idx 空洞）；
 * [MonthUx-fixR1] 默认 1 张 = 读取物化时种入的 idx0 真实行，读取层零合成。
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
import { isMonthSeeded, markMonthSeeded, materializeMonth } from '../domain/ops/month.js';
import { getDayBriefs } from './day.js';

export function monthGridRange(month: string): { from: string; to: string } {
  const r = sharedGridRange(month);
  if (!r) throw new AppError('ValidationError', '月份非法');
  return { from: r.from, to: r.to };
}

/**
 * 读取时物化（docs/03 §2 [MonthUx-fixR3]）：已物化标记走独立 seeded_months 表
 * （不再用 months 业务行——month.patch 可创建、undo 可移除 months 行，标记会随之
 * 丢失，造成「先 month.patch 后 GET → 永不补种」的 0 TO DO / 0 习惯月）。
 * 未标记月份（同事务，由路由层 tx 包裹）：months 行不存在则建行（全默认）→
 * materializeMonth 补种（todos 补到 TODO_SEED_MIN 只补缺口，原行不动；
 * habits 无任何真实行才补 idx0 默认行）→ 写 seeded_months 标记。
 * 标记后 GET 永不补种：todo.delete / habit.delete 全删均被尊重。
 * 不写 changes、不发 SSE：月份一次性模板初始化，不是用户编辑
 * （docs/00 D4/D5 设计例外，R7 边界）。
 */
export function seedMonthOnRead(db: DatabaseSync, month: string, now: number): void {
  if (!isValidMonth(month)) throw new AppError('ValidationError', '月份非法');
  if (isMonthSeeded(db, month)) return;
  if (!db.prepare('SELECT 1 FROM months WHERE month = ?').get(month)) {
    db.prepare(
      `INSERT INTO months(month, rate, income, expense, balance, saving, updated_at)
       VALUES (?, 0, '', '', '', '', ?)`,
    ).run(month, now);
  }
  materializeMonth(db, month, now);
  markMonthSeeded(db, month, now);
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
