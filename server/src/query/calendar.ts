/**
 * 年历小绿点（docs/04 §3、docs/02 §4 dayHasContent）。
 */

import type { DatabaseSync } from 'node:sqlite';
import { isValidYmd } from '@serai-agenda/shared';
import { AppError } from '../errors.js';

/** 一条 UNION 查询：slots 的 date ∪ days 中 grid/summary 非空的 date */
export function getCalendarMarks(db: DatabaseSync, from: string, to: string): string[] {
  if (!isValidYmd(from) || !isValidYmd(to))
    throw new AppError('ValidationError', '日期非法');
  const rows = db
    .prepare(
      `SELECT date FROM slots WHERE date BETWEEN ? AND ?
       UNION
       SELECT date FROM days WHERE date BETWEEN ? AND ? AND (grid <> '' OR summary <> '')
       ORDER BY date ASC`,
    )
    .all(from, to, from, to) as { date: string }[];
  return rows.map((r) => r.date);
}
