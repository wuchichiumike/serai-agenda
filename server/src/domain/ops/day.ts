/**
 * 日计划 Op：slot.set / slot.clear / slot.move / day.patch（docs/03 §2）。
 */

import type { DatabaseSync } from 'node:sqlite';
import { normalizeSingleLine, normalizeText } from '@serai-agenda/shared';
import { AppError } from '../../errors.js';
import { formatDateLabel, hourLabel } from '../labels.js';
import { keyOf, readRow, upsertMerged, type EntityKey } from './common.js';
import type { OpHandler, OpOf } from './types.js';

const slotKey = (date: string, hour: number): EntityKey => keyOf('slots', [date, hour]);

function setSlot(
  db: DatabaseSync,
  date: string,
  hour: number,
  text: string,
  now: number,
): void {
  db.prepare(
    `INSERT INTO slots(date, hour, text, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(date, hour) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
  ).run(date, hour, text, now);
}

function delSlot(db: DatabaseSync, date: string, hour: number): void {
  db.prepare('DELETE FROM slots WHERE date = ? AND hour = ?').run(date, hour);
}

export const slotSet: OpHandler<OpOf<'slot.set'>> = {
  touches: (op) => [slotKey(op.date, op.hour)],
  apply: (op, db, now) => {
    const text = normalizeSingleLine(op.text);
    if (text === '') delSlot(db, op.date, op.hour);
    else setSlot(db, op.date, op.hour, text, now);
  },
  preview: (op, db, today) => {
    const cur = readRow(db, slotKey(op.date, op.hour));
    const text = normalizeSingleLine(op.text);
    return {
      kind: cur ? 'mod' : 'add',
      label: `${formatDateLabel(op.date, today)} ${hourLabel(op.hour)}`,
      before: cur ? String(cur['text']) : undefined,
      after: text || undefined,
      warn:
        cur && text && String(cur['text']) !== text
          ? `将覆盖：${String(cur['text'])}`
          : undefined,
    };
  },
};

export const slotClear: OpHandler<OpOf<'slot.clear'>> = {
  touches: (op) => [slotKey(op.date, op.hour)],
  apply: (op, db) => delSlot(db, op.date, op.hour), // 行不存在不报错（03 §2）
  preview: (op, db, today) => {
    const cur = readRow(db, slotKey(op.date, op.hour));
    return {
      kind: 'del',
      label: `${formatDateLabel(op.date, today)} ${hourLabel(op.hour)}`,
      before: cur ? String(cur['text']) : undefined,
    };
  },
};

export const slotMove: OpHandler<OpOf<'slot.move'>> = {
  touches: (op) => [slotKey(op.date, op.hour), slotKey(op.toDate, op.toHour)],
  apply: (op, db, now) => {
    if (op.date === op.toDate && op.hour === op.toHour) {
      throw new AppError('ValidationError', '源和目标相同');
    }
    const src = readRow(db, slotKey(op.date, op.hour));
    if (!src) throw new AppError('NotFound', '源时段没有安排');
    const dst = readRow(db, slotKey(op.toDate, op.toHour));
    const mode = op.onConflict ?? 'fail';
    if (dst && mode === 'fail') {
      throw new AppError('Conflict', '目标时段已有安排', { text: String(dst['text']) });
    }
    const srcText = String(src['text']);
    if (dst && mode === 'swap') {
      setSlot(db, op.toDate, op.toHour, srcText, now);
      setSlot(db, op.date, op.hour, String(dst['text']), now);
      return;
    }
    // overwrite 与目标为空：目标写入源文本，删除源
    setSlot(db, op.toDate, op.toHour, srcText, now);
    delSlot(db, op.date, op.hour);
  },
  preview: (op, db, today) => {
    const src = readRow(db, slotKey(op.date, op.hour));
    const dst = readRow(db, slotKey(op.toDate, op.toHour));
    const sameDay = op.date === op.toDate;
    const target = sameDay
      ? hourLabel(op.toHour)
      : `${formatDateLabel(op.toDate, today)} ${hourLabel(op.toHour)}`;
    const mode = op.onConflict ?? 'fail';
    return {
      kind: 'move',
      label: `${formatDateLabel(op.date, today)} ${hourLabel(op.hour)} → ${target}`,
      before: src ? String(src['text']) : undefined,
      after: src ? String(src['text']) : undefined,
      warn: dst && mode !== 'fail' ? `将覆盖：${String(dst['text'])}` : undefined,
    };
  },
};

const DAY_FIELDS = {
  grid: '方格区',
  summary: '今日小结',
  mood: '心情',
  weather: '天气',
} as const;

export const dayPatch: OpHandler<OpOf<'day.patch'>> = {
  touches: (op) => [keyOf('days', [op.date])],
  apply: (op, db, now) => {
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.grid !== undefined) patch['grid'] = normalizeText(op.grid);
    if (op.summary !== undefined) patch['summary'] = normalizeText(op.summary);
    if (op.mood !== undefined) patch['mood'] = op.mood;
    if (op.weather !== undefined) patch['weather'] = op.weather;
    upsertMerged(db, 'days', [op.date], patch, now);
  },
  preview: (op, db, today) => {
    const cur = readRow(db, keyOf('days', [op.date]));
    const fields = (Object.keys(DAY_FIELDS) as (keyof typeof DAY_FIELDS)[])
      .filter((f) => op[f] !== undefined)
      .map((f) => ({
        label: DAY_FIELDS[f],
        before: cur ? String(cur[f] ?? '') : '',
        after: op[f] === null ? '' : String(op[f]),
      }));
    const first = fields[0]!;
    return {
      kind: 'mod',
      label: `${formatDateLabel(op.date, today)} ${first.label}`,
      before: first.before || undefined,
      after: first.after || undefined,
    };
  },
};
