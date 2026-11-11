/**
 * 月视图查询（docs/04 §3）。
 * [MonthUx 需求①] 读取月视图前由路由层调 seedMonthOnRead 幂等物化：
 * months 行不存在则建行，并把该月 todos 补到 TODO_SEED_MIN 条真实空行；
 * months 行已存在 = 已物化，之后不再补种（todo.delete 删行尊重用户删除）。
 * [MonthUx-final D2] month.patch 建 months 行时同事务调 seedMonthContent 补种。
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
 * [MonthUx-final D2] 月内容补种（幂等，seedMonthOnRead 与 month.patch apply 共用）：
 * habits 零行 → 种 1 条 idx0 默认行（name 空、checked=[]）；
 * todos 不足 TODO_SEED_MIN → 补空 text 真实行到 3（uuid、position 接续）。
 * 已有 ≥3 todo 不补、有 habit 行不塞。不写 changes、不发 SSE：视图物化不是用户编辑。
 * 返回新建行的定位（todo id / habit idx），month.patch 据此把补种行写进快照，undo 可删。
 */
export function seedMonthContent(
  db: DatabaseSync,
  month: string,
  now: number,
): { todoIds: string[]; habitIdxs: number[] } {
  const created = { todoIds: [] as string[], habitIdxs: [] as number[] };
  const h = db
    .prepare('SELECT COUNT(*) AS c FROM habits WHERE month = ?')
    .get(month) as { c: number };
  if (h.c === 0) {
    db.prepare(
      `INSERT INTO habits(month, idx, name, checked, updated_at)
       VALUES (?, 0, '', '[]', ?)`,
    ).run(month, now);
    created.habitIdxs.push(0);
  }
  const agg = db
    .prepare(
      'SELECT COUNT(*) AS c, COALESCE(MAX(position), 0) AS maxPos FROM todos WHERE month = ?',
    )
    .get(month) as { c: number; maxPos: number };
  const need = TODO_SEED_MIN - agg.c;
  if (need > 0) {
    const stmt = db.prepare(
      'INSERT INTO todos(id, month, text, done, position, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
    );
    for (let i = 0; i < need; i++) {
      const id = randomUUID();
      stmt.run(id, month, '', agg.maxPos + 1 + i, now);
      created.todoIds.push(id);
    }
  }
  return created;
}

/**
 * 读取时物化（docs/03 §2 [MonthUx]）：months 行是「已物化」标记——
 * 行不存在 → 建行 + seedMonthContent 补种（todos 到 TODO_SEED_MIN 条空行 +
 * habits idx0 默认行，[MonthUx-fixR1] 默认习惯卡实条化，读取层零合成）。
 * 行已存在 → 零写入。因此重复 GET 不重复种，todo.delete / habit.delete 之后
 * 也不自动补种。月份合法性由路由与 getMonthView 校验，此处不重复防御。
 */
export function seedMonthOnRead(db: DatabaseSync, month: string, now: number): void {
  const exists = db.prepare('SELECT 1 FROM months WHERE month = ?').get(month);
  if (exists) return;
  // [MonthUx-final D3] 双设备并发首开同一新月：后到者撞主键 → OR IGNORE 零写入
  db.prepare(
    `INSERT OR IGNORE INTO months(month, rate, income, expense, balance, saving, updated_at)
     VALUES (?, 0, '', '', '', '', ?)`,
  ).run(month, now);
  seedMonthContent(db, month, now);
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
