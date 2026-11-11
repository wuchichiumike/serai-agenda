/**
 * 月计划 Op：month.patch / todo.* / habit.*（docs/03 §2）。
 */

import {
  HABIT_IDX_MAX,
  HABIT_MAX_CARDS,
  daysInMonth,
  normalizeSingleLine,
  parseYm,
} from '@serai-agenda/shared';
import { AppError } from '../../errors.js';
import type { DatabaseSync } from 'node:sqlite';
import { seedMonthContent } from '../../query/month.js';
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
  apply: (op, db, now, _created, extra) => {
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.rate !== undefined) patch['rate'] = op.rate;
    for (const f of ['income', 'expense', 'balance', 'saving'] as const) {
      if (op[f] !== undefined) patch[f] = normalizeSingleLine(op[f]!);
    }
    const existed = readRow(db, keyOf('months', [op.month]));
    upsertMerged(db, 'months', [op.month], patch, now);
    // [MonthUx-final D2] months 行 = 已物化标记：agent 先 month.patch 建行会让
    // 用户首开 GET 跳过播种（需求①⑤静默失效），故仅在本次首建该月时同事务补种。
    // 已物化月份的 patch 一律零补种，尊重用户删除。补种新行键并入 extra 快照
    // （before=null），undo 连补种行一起删，全表可逆。
    if (!existed) {
      const seeded = seedMonthContent(db, op.month, now);
      mergeExtra(
        extra,
        [
          ...seeded.todoIds.map((id) => keyOf('todos', [id])),
          ...seeded.habitIdxs.map((i) => keyOf('habits', [op.month, i])),
        ],
        {},
      );
    }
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

/**
 * [MonthUx 需求⑤] habit.add 的落位计划（touches 与 apply 共用，同事务内状态一致）：
 * after 缺省 = append 落 0..3 最小空闲槽、不动老行（[MonthUx-final D1]：有空洞时
 * max+1 会撞 CHECK(idx BETWEEN 0 AND 3) → 500）；null = 插最前；数字 n = 插在第 n 张
 * 之后，插入点及之后的卡片整体 +1；上限 HABIT_MAX_CARDS 张。
 * affected = 写前/写后值会不同的全部槽位（移位链的每个源与终点都要进快照，
 * undo 才能删掉链尾的新位置行）。
 */
function planHabitAdd(
  db: DatabaseSync,
  month: string,
  after?: number | null,
): { newIdx: number; shiftIdxs: number[]; affected: number[] } {
  const rows = db
    .prepare('SELECT idx FROM habits WHERE month = ? ORDER BY idx ASC')
    .all(month) as { idx: number }[];
  if (rows.length >= HABIT_MAX_CARDS) {
    throw new AppError(
      'ValidationError',
      `习惯卡片最多 ${HABIT_MAX_CARDS} 张，先删一张再加`,
    );
  }
  const max = rows.length ? Math.max(...rows.map((r) => r.idx)) : -1;
  let newIdx: number;
  let shiftIdxs: number[];
  let affected: number[];
  if (after === undefined) {
    // append：最小空闲槽（rows.length < 上限守卫下 0..3 必存在），不移动老行
    const used = new Set(rows.map((r) => r.idx));
    newIdx = 0;
    while (used.has(newIdx)) newIdx++;
    shiftIdxs = [];
    affected = [newIdx];
  } else {
    if (after !== null && !rows.some((r) => r.idx === after))
      throw new AppError('NotFound', 'after 指向的习惯卡片不存在');
    newIdx = after === null ? 0 : after + 1;
    // 插位移位链终点 = max+1（尾行必被移），越出 CHECK 0..3 → 400 而非 500
    if (max + 1 > HABIT_IDX_MAX)
      throw new AppError(
        'ValidationError',
        `习惯卡片最多 ${HABIT_MAX_CARDS} 张，尾槽占用无法插位，先删一张`,
      );
    shiftIdxs = rows.filter((r) => r.idx >= newIdx).map((r) => r.idx);
    affected = [];
    for (let i = newIdx; i <= max + 1; i++) affected.push(i);
  }
  return { newIdx, shiftIdxs, affected };
}

export const habitAdd: OpHandler<OpOf<'habit.add'>> = {
  touches: (op, db) => {
    const { affected } = planHabitAdd(db, op.month, op.after);
    return affected.map((i) => keyOf('habits', [op.month, i]));
  },
  apply: (op, db, now) => {
    const { newIdx, shiftIdxs } = planHabitAdd(db, op.month, op.after);
    // 从大到小逐个 +1，避开 PK 瞬时冲突
    const upd = db.prepare(
      'UPDATE habits SET idx = ?, updated_at = ? WHERE month = ? AND idx = ?',
    );
    for (const i of [...shiftIdxs].sort((a, b) => b - a))
      upd.run(i + 1, now, op.month, i);
    db.prepare(
      'INSERT INTO habits(month, idx, name, checked, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(op.month, newIdx, normalizeSingleLine(op.name ?? ''), '[]', now);
  },
  preview: (op, _db, _today) => {
    const name = normalizeSingleLine(op.name ?? '');
    return {
      kind: 'add',
      label: `${monthLabel(op.month)} 习惯卡片`,
      after: name || undefined,
    };
  },
};

export const habitDelete: OpHandler<OpOf<'habit.delete'>> = {
  touches: (op) => [keyOf('habits', [op.month, op.idx])],
  apply: (op, db) => {
    const key = keyOf('habits', [op.month, op.idx]);
    if (!readRow(db, key)) throw new AppError('NotFound', '习惯卡片不存在');
    db.prepare('DELETE FROM habits WHERE month = ? AND idx = ?').run(op.month, op.idx);
  },
  preview: (op, db, _today) => {
    const cur = readRow(db, keyOf('habits', [op.month, op.idx]));
    const name = String(cur?.['name'] ?? '');
    return {
      kind: 'del',
      label: `${monthLabel(op.month)} 习惯${name ? `《${name}》` : op.idx + 1}`,
      before: name || undefined,
    };
  },
};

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
