/**
 * 月计划 Op：month.patch / todo.* / habit.*（docs/03 §2）。
 */

import { daysInMonth, normalizeSingleLine, parseYm } from '@serai-agenda/shared';
import { AppError } from '../../errors.js';
import { monthLabel } from '../labels.js';
import { positionAfter } from '../position.js';
import { keyOf, mergeExtra, readRow, upsertMerged, type Row } from './common.js';
import type { OpHandler, OpOf } from './types.js';

const MONTH_FIELDS = {
  rate: '碎银几两',
  income: '收入',
  expense: '支出',
  balance: '结余',
  saving: '储蓄',
} as const;

export const monthPatch: OpHandler<OpOf<'month.patch'>> = {
  touches: (op) => [keyOf('months', [op.month])],
  apply: (op, db, now) => {
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.rate !== undefined) patch['rate'] = op.rate;
    for (const f of ['income', 'expense', 'balance', 'saving'] as const) {
      if (op[f] !== undefined) patch[f] = normalizeSingleLine(op[f]!);
    }
    upsertMerged(db, 'months', [op.month], patch, now);
  },
  preview: (op, db, _today) => {
    const cur = readRow(db, keyOf('months', [op.month]));
    const fields = (Object.keys(MONTH_FIELDS) as (keyof typeof MONTH_FIELDS)[])
      .filter((f) => op[f] !== undefined)
      .map((f) => ({
        label: MONTH_FIELDS[f],
        before: cur ? String(cur[f] ?? '') : '',
        after: String(op[f]),
      }));
    const first = fields[0]!;
    return {
      kind: 'mod',
      label: `${monthLabel(op.month)} ${first.label}`,
      before: first.before || undefined,
      after: first.after || undefined,
    };
  },
};

// —— todos ——

function todoRowText(row: Row): string {
  return String(row['text'] ?? '');
}

export const todoAdd: OpHandler<OpOf<'todo.add'>> = {
  touches: (op) => [keyOf('todos', [op.id!])], // id 由 applyOps 预分配
  apply: (op, db, now, _created, extra) => {
    const key = keyOf('todos', [op.id!]);
    if (readRow(db, key)) throw new AppError('Conflict', 'id 已存在');
    const { position, renumbered, renumberedBefore } = positionAfter(
      db,
      'todos',
      { month: op.month },
      op.after,
    );
    mergeExtra(extra, renumbered, renumberedBefore);
    db.prepare(
      'INSERT INTO todos(id, month, text, done, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(op.id!, op.month, normalizeSingleLine(op.text), op.done ? 1 : 0, position, now);
  },
  preview: (op, _db, _today) => ({
    kind: 'todo',
    label: `${monthLabel(op.month)} 待办`,
    after: normalizeSingleLine(op.text) || undefined,
  }),
};

export const todoPatch: OpHandler<OpOf<'todo.patch'>> = {
  touches: (op) => [keyOf('todos', [op.id])],
  apply: (op, db, now) => {
    const key = keyOf('todos', [op.id]);
    const cur = readRow(db, key);
    if (!cur) throw new AppError('NotFound', '待办不存在');
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.text !== undefined) patch['text'] = normalizeSingleLine(op.text);
    if (op.done !== undefined) patch['done'] = op.done ? 1 : 0;
    if (op.month !== undefined) patch['month'] = op.month;
    upsertMerged(db, 'todos', [op.id], patch, now);
  },
  preview: (op, db, _today) => {
    const cur = readRow(db, keyOf('todos', [op.id]));
    return {
      kind: 'todo',
      label: `${monthLabel(String(cur?.['month'] ?? ''))} 待办`,
      before: cur ? todoRowText(cur) : undefined,
      after: op.text !== undefined ? normalizeSingleLine(op.text) : undefined,
    };
  },
};

export const todoDelete: OpHandler<OpOf<'todo.delete'>> = {
  touches: (op) => [keyOf('todos', [op.id])],
  apply: (op, db) => {
    const key = keyOf('todos', [op.id]);
    if (!readRow(db, key)) throw new AppError('NotFound', '待办不存在');
    db.prepare('DELETE FROM todos WHERE id = ?').run(op.id);
  },
  preview: (op, db, _today) => {
    const cur = readRow(db, keyOf('todos', [op.id]));
    return {
      kind: 'todo',
      label: `${monthLabel(String(cur?.['month'] ?? ''))} 待办`,
      before: cur ? todoRowText(cur) : undefined,
    };
  },
};

export const todoMove: OpHandler<OpOf<'todo.move'>> = {
  touches: (op) => [keyOf('todos', [op.id])],
  apply: (op, db, now, _created, extra) => {
    const cur = readRow(db, keyOf('todos', [op.id]));
    if (!cur) throw new AppError('NotFound', '待办不存在');
    const { position, renumbered, renumberedBefore } = positionAfter(
      db,
      'todos',
      { month: String(cur['month']) },
      op.after,
    );
    mergeExtra(extra, renumbered, renumberedBefore);
    db.prepare('UPDATE todos SET position = ?, updated_at = ? WHERE id = ?').run(
      position,
      now,
      op.id,
    );
  },
  preview: () => ({ kind: 'todo', label: '调整顺序' }),
};

// —— habits ——

export const habitPatch: OpHandler<OpOf<'habit.patch'>> = {
  touches: (op) => [keyOf('habits', [op.month, op.idx])],
  apply: (op, db, now) => {
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.name !== undefined) patch['name'] = normalizeSingleLine(op.name);
    upsertMerged(db, 'habits', [op.month, op.idx], patch, now);
  },
  preview: (op, db, _today) => {
    const cur = readRow(db, keyOf('habits', [op.month, op.idx]));
    return {
      kind: 'mod',
      label: `${monthLabel(op.month)} 习惯${op.idx + 1} 名称`,
      before: cur ? String(cur['name']) : '',
      after: op.name !== undefined ? normalizeSingleLine(op.name) : undefined,
    };
  },
};

export const habitCheck: OpHandler<OpOf<'habit.check'>> = {
  touches: (op) => [keyOf('habits', [op.month, op.idx])],
  apply: (op, db, now) => {
    const p = parseYm(op.month);
    if (!p) throw new AppError('ValidationError', '月份非法');
    if (op.day > daysInMonth(p.year, p.month)) {
      throw new AppError('ValidationError', 'day 超出当月天数');
    }
    const key = keyOf('habits', [op.month, op.idx]);
    const cur = readRow(db, key);
    const set = new Set<number>(JSON.parse(String(cur?.['checked'] ?? '[]')) as number[]);
    if (op.checked) set.add(op.day);
    else set.delete(op.day);
    const checked = JSON.stringify([...set].sort((a, b) => a - b));
    upsertMerged(db, 'habits', [op.month, op.idx], { checked }, now);
  },
  preview: (op, db, _today) => {
    const cur = readRow(db, keyOf('habits', [op.month, op.idx]));
    const name = String(cur?.['name'] ?? '');
    return {
      kind: 'todo',
      label: `${monthLabel(op.month)} 习惯${name ? `《${name}》` : op.idx + 1} ${op.day} 日`,
      after: op.checked ? '打卡' : '取消打卡',
    };
  },
};
