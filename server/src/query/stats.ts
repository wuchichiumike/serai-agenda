/**
 * This Year 只读统计（docs/02 §4、docs/05 query/stats.ts，D15）。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { YearStats } from '@serai-agenda/shared';

export function yearStats(db: DatabaseSync, year: number): YearStats {
  const books = (
    db
      .prepare("SELECT COUNT(*) AS n FROM readings WHERE year = ? AND trim(title) <> ''")
      .get(year) as { n: number }
  ).n;
  const movies = (
    db
      .prepare("SELECT COUNT(*) AS n FROM movies WHERE year = ? AND trim(title) <> ''")
      .get(year) as { n: number }
  ).n;
  const cityRows = db
    .prepare(
      `SELECT DISTINCT trim(city) AS city FROM list_items
       WHERE year = ? AND list = 'travel' AND done = 1 AND trim(city) <> ''
       ORDER BY city ASC`,
    )
    .all(year) as { city: string }[];
  const wish = db
    .prepare(
      `SELECT COUNT(*) AS filled, COALESCE(SUM(done), 0) AS done FROM list_items
       WHERE year = ? AND list = 'wish' AND trim(text) <> ''`,
    )
    .get(year) as { filled: number; done: number };
  return {
    books,
    movies,
    cities: cityRows.length,
    cityList: cityRows.map((r) => r.city),
    wishDone: Number(wish.done),
    wishFilled: Number(wish.filled),
  };
}
