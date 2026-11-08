/**
 * 全局搜索（docs/05 query/search.ts）。LIKE 精确/包含 + 最长公共子串模糊后备。
 */

import type { DatabaseSync } from 'node:sqlite';
import {
  addDays,
  longestCommonSubstring,
  FUZZY_MIN_LCS,
  type SearchHit,
} from '@serai-agenda/shared';

const MAX_Q = 100;

function escapeLike(q: string): string {
  return q.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function dayDist(date: string, today: string): number {
  const a = Date.parse(`${date}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) ? 1e9 : Math.abs(a - b) / 86400000;
}

function score(q: string, text: string): number | null {
  const t = text.trim();
  if (t === '') return null;
  if (t === q) return 3;
  if (t.includes(q)) return 2;
  const lcs = longestCommonSubstring(q, t);
  return lcs >= FUZZY_MIN_LCS ? lcs / q.length : null;
}

export function search(
  db: DatabaseSync,
  rawQ: string,
  opts: { from?: string; to?: string; limit: number; today: string },
): SearchHit[] {
  const q = rawQ.trim().slice(0, MAX_Q);
  if (q === '') return [];
  const like = `%${escapeLike(q)}%`;
  const hits: SearchHit[] = [];
  const { from, to } = opts;

  // 1) slots
  const slotRows = db
    .prepare(
      `SELECT date, hour, text FROM slots
       WHERE text LIKE ? ESCAPE '\\' ${from && to ? 'AND date BETWEEN ? AND ?' : ''}`,
    )
    .all(...([like, ...(from && to ? [from, to] : [])] as never[])) as {
    date: string;
    hour: number;
    text: string;
  }[];
  for (const r of slotRows) {
    const s = score(q, r.text);
    if (s !== null)
      hits.push({ kind: 'slot', date: r.date, hour: r.hour, text: r.text, score: s });
  }

  // 2) todos
  const todoRows = db
    .prepare(
      `SELECT id, text FROM todos WHERE text LIKE ? ESCAPE '\\' ${from && to ? 'AND month BETWEEN ? AND ?' : ''}`,
    )
    .all(
      ...([like, ...(from && to ? [from.slice(0, 7), to.slice(0, 7)] : [])] as never[]),
    ) as {
    id: string;
    text: string;
  }[];
  for (const r of todoRows) {
    const s = score(q, r.text);
    if (s !== null) hits.push({ kind: 'todo', id: r.id, text: r.text, score: s });
  }

  // 3) list_items（text 与 city）
  const yearFrom = from ? Number(from.slice(0, 4)) : null;
  const yearTo = to ? Number(to.slice(0, 4)) : null;
  const listRows = db
    .prepare(
      `SELECT id, year, text, city FROM list_items WHERE (text LIKE ? ESCAPE '\\' OR city LIKE ? ESCAPE '\\') ${
        yearFrom !== null && yearTo !== null ? 'AND year BETWEEN ? AND ?' : ''
      }`,
    )
    .all(
      ...([
        like,
        like,
        ...(yearFrom !== null && yearTo !== null ? [yearFrom, yearTo] : []),
      ] as never[]),
    ) as {
    id: string;
    year: number;
    text: string;
    city: string;
  }[];
  for (const r of listRows) {
    const s = Math.max(score(q, r.text) ?? 0, score(q, r.city) ?? 0);
    if (s > 0)
      hits.push({
        kind: 'list',
        id: r.id,
        date: `${r.year}-01-01`,
        text: [r.city, r.text].filter(Boolean).join(' · '),
        score: s,
      });
  }

  // 4) projects
  const projRows = db
    .prepare(
      `SELECT id, title, date FROM projects WHERE deleted_at IS NULL AND title LIKE ? ESCAPE '\\' ${
        from && to ? 'AND (date IS NULL OR date BETWEEN ? AND ?)' : ''
      }`,
    )
    .all(...([like, ...(from && to ? [from, to] : [])] as never[])) as {
    id: string;
    title: string;
    date: string | null;
  }[];
  for (const r of projRows) {
    const s = score(q, r.title);
    if (s !== null)
      hits.push({
        kind: 'project',
        id: r.id,
        date: r.date ?? undefined,
        text: r.title,
        score: s,
      });
  }

  // 5) readings / movies
  const readRows = db
    .prepare(
      `SELECT id, year, title FROM readings WHERE title LIKE ? ESCAPE '\\' ${
        yearFrom !== null && yearTo !== null ? 'AND year BETWEEN ? AND ?' : ''
      }`,
    )
    .all(
      ...([
        like,
        ...(yearFrom !== null && yearTo !== null ? [yearFrom, yearTo] : []),
      ] as never[]),
    ) as {
    id: string;
    year: number;
    title: string;
  }[];
  for (const r of readRows) {
    const s = score(q, r.title);
    if (s !== null)
      hits.push({
        kind: 'reading',
        id: r.id,
        date: `${r.year}-01-01`,
        text: r.title,
        score: s,
      });
  }
  const movieRows = db
    .prepare(
      `SELECT id, year, title FROM movies WHERE title LIKE ? ESCAPE '\\' ${
        yearFrom !== null && yearTo !== null ? 'AND year BETWEEN ? AND ?' : ''
      }`,
    )
    .all(
      ...([
        like,
        ...(yearFrom !== null && yearTo !== null ? [yearFrom, yearTo] : []),
      ] as never[]),
    ) as {
    id: string;
    year: number;
    title: string;
  }[];
  for (const r of movieRows) {
    const s = score(q, r.title);
    if (s !== null)
      hits.push({
        kind: 'movie',
        id: r.id,
        date: `${r.year}-01-01`,
        text: r.title,
        score: s,
      });
  }

  // 6) 模糊后备：无命中且 q ≥ 2 字时扫描 [today-30, today+60] 的 slots
  //    （和 prototype findEntry 的 similarity 一致）
  if (hits.length === 0 && q.length >= 2) {
    const f = addDays(opts.today, -30)!;
    const t = addDays(opts.today, 60)!;
    const rows = db
      .prepare('SELECT date, hour, text FROM slots WHERE date BETWEEN ? AND ?')
      .all(f, t) as { date: string; hour: number; text: string }[];
    for (const r of rows) {
      const lcs = longestCommonSubstring(q, r.text);
      if (lcs >= FUZZY_MIN_LCS) {
        hits.push({
          kind: 'slot',
          date: r.date,
          hour: r.hour,
          text: r.text,
          score: lcs / q.length,
        });
      }
    }
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (
      dayDist(a.date ?? opts.today, opts.today) -
      dayDist(b.date ?? opts.today, opts.today)
    );
  });
  return hits.slice(0, Math.max(1, Math.min(opts.limit, 50)));
}
