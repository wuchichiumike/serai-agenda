/**
 * 日视图查询（docs/04 §3 读取）。纯读取；不存在的行用默认值补齐（02 §3）。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { DayBrief, DayView } from '@serai-agenda/shared';
import { addDays, isValidYmd } from '@serai-agenda/shared';
import { AppError } from '../errors.js';

export function getDayView(db: DatabaseSync, date: string): DayView {
  if (!isValidYmd(date)) throw new AppError('ValidationError', '日期非法');
  const day = db
    .prepare('SELECT grid, summary, mood, weather FROM days WHERE date = ?')
    .get(date) as
    | { grid: string; summary: string; mood: number | null; weather: number | null }
    | undefined;
  const slots: Record<string, string> = {};
  const rows = db
    .prepare('SELECT hour, text FROM slots WHERE date = ? ORDER BY hour ASC')
    .all(date) as { hour: number; text: string }[];
  for (const r of rows) slots[String(r.hour)] = r.text;
  return {
    date,
    grid: day?.grid ?? '',
    summary: day?.summary ?? '',
    mood: day?.mood ?? null,
    weather: day?.weather ?? null,
    slots,
  };
}

function briefsFor(db: DatabaseSync, dates: string[]): DayBrief[] {
  if (dates.length === 0) return [];
  const ph = dates.map(() => '?').join(', ');
  const slotRows = db
    .prepare(
      `SELECT date, hour, text FROM slots WHERE date IN (${ph}) ORDER BY date, hour ASC`,
    )
    .all(...dates) as { date: string; hour: number; text: string }[];
  const dayRows = db
    .prepare(`SELECT date, grid, summary FROM days WHERE date IN (${ph})`)
    .all(...dates) as { date: string; grid: string; summary: string }[];
  const slotsByDate = new Map<string, [number, string][]>();
  for (const r of slotRows) {
    const arr = slotsByDate.get(r.date) ?? [];
    arr.push([r.hour, r.text]);
    slotsByDate.set(r.date, arr);
  }
  const metaByDate = new Map(dayRows.map((r) => [r.date, r]));
  return dates.map((date) => {
    const slots = slotsByDate.get(date) ?? [];
    const d = metaByDate.get(date);
    return {
      date,
      slots,
      hasContent: slots.length > 0 || Boolean(d?.grid) || Boolean(d?.summary),
    };
  });
}

/** 区间内每天都返回一项（docs/05 query/day.ts） */
export function getDayBriefs(db: DatabaseSync, from: string, to: string): DayBrief[] {
  if (!isValidYmd(from) || !isValidYmd(to))
    throw new AppError('ValidationError', '日期非法');
  if (to < from) return [];
  const dates: string[] = [];
  let cur: string | null = from;
  while (cur && cur <= to) {
    dates.push(cur);
    if (dates.length > 400) break; // 防御性上限
    cur = addDays(cur, 1);
  }
  return briefsFor(db, dates);
}
