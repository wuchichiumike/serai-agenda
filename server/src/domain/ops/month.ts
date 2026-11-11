/**
 * 月计划 Op：month.patch / todo.* / habit.*（docs/03 §2）。
 */

import { randomUUID } from 'node:crypto';
import {
  HABIT_IDX_MAX,
  HABIT_MAX_CARDS,
  TODO_SEED_MIN,
  daysInMonth,
  normalizeSingleLine,
  parseYm,
} from '@serai-agenda/shared';
import { AppError } from '../../errors.js';
import type { DatabaseSync } from 'node:sqlite';
import { monthLabel } from '../labels.js';
import { positionAfter } from '../position.js';
import type { EntityKey } from '../rows.js';
import { keyOf, mergeExtra, readRow, upsertMerged, type Row } from './common.js';
import type { OpHandler, OpOf } from './types.js';

// —— [MonthUx-fixR3] 月份模板初始化（月计划一次性种子，docs/00 D4/D5 例外，R7 边界）——

/**
 * 物化一个月份的空种子：todos 补到 TODO_SEED_MIN（只补缺口，原行 id/position/
 * 文本/勾选不动），habits 无任何真实行才补 idx0 默认行（已有卡不塞默认）。
 * 返回新建键与写前快照（全 null），供 applyOps 的 month.patch 路径并入 undo；
 * 读取层 seedMonthOnRead 不走 applyOps，忽略返回值即可。
 */
export function materializeMonth(
  db: DatabaseSync,
  month: string,
  now: number,
): { keys: EntityKey[]; before: Record<EntityKey, Row | null> } {
  const keys: EntityKey[] = [];
  const before: Record<EntityKey, Row | null> = {};
  const agg = db
    .prepare(
      'SELECT COUNT(*) AS c, COALESCE(MAX(position), 0) AS maxPos FROM todos WHERE month = ?',
    )
    .get(month) as { c: number; maxPos: number };
  const ins = db.prepare(
    'INSERT INTO todos(id, month, text, done, position, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
  );
  for (let i = 0; i < TODO_SEED_MIN - agg.c; i++) {
    const id = randomUUID();
    ins.run(id, month, '', agg.maxPos + 1 + i, now);
    const k = keyOf('todos', [id]);
    keys.push(k);
    before[k] = null;
  }
  const hc = db
    .prepare('SELECT COUNT(*) AS c FROM habits WHERE month = ?')
    .get(month) as { c: number };
  if (hc.c === 0) {
    db.prepare(
      "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES (?, 0, '', '[]', ?)",
    ).run(month, now);
    const k = keyOf('habits', [month, 0]);
    keys.push(k);
    before[k] = null;
  }
  return { keys, before };
}

/**
 * 已物化标记（[MonthUx-fixR3]）：独立 seeded_months 表承载，不用 months 业务行
 * （month.patch/undo 可创建/移除 months 行，标记会随之丢失 = R3 根因）；
 * 不在 rows.ts TABLES 快照范围内——撤销 month.patch 不回收标记，标记持久。
 */
export function isMonthSeeded(db: DatabaseSync, month: string): boolean {
  return (
    db.prepare('SELECT 1 FROM seeded_months WHERE month = ?').get(month) !== undefined
  );
}

export function markMonthSeeded(db: DatabaseSync, month: string, now: number): void {
  db.prepare('INSERT OR IGNORE INTO seeded_months(month, seeded_at) VALUES (?, ?)').run(
    month,
    now,
  );
}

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
    // [MonthUx-fixR3] 新建 months 行 = 该月第一次被业务写入（可能先于任何 GET）：
    // 同一 applyOps 事务内种入 3 todos + 1 habit 并落标记，杜绝「先 month.patch
    // 后 GET → 永不补种」的 0 TO DO/0 习惯月。
    // [MonthUx-fixR11] 种入前必须查 seeded_months 标记：undo 会删 months 行但标记
    // 持久（R3 设计），只看 months 行缺失会把「撤销过的已标记月」误判为新 month
    // 重种——标记后永不补种对 GET 与 month.patch 两条路径一致生效。
    const cur = readRow(db, keyOf('months', [op.month]));
    upsertMerged(db, 'months', [op.month], patch, now);
    if (!cur && !isMonthSeeded(db, op.month)) {
      const seed = materializeMonth(db, op.month, now);
      mergeExtra(extra, seed.keys, seed.before);
      markMonthSeeded(db, op.month, now);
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
 * [MonthUx-fixR2] habit.add 的有界确定落位计划（全部结果 ∈ 0..3，任何路径不越 CHECK）：
 * - after 缺省（append）：取 0..3 最小空闲槽（优先填空洞），不动既有卡；
 * - after=null/n（插位）：尾槽空闲（max<3）→ 插入后缀自然 +1（前缀与空洞保持）；
 *   尾槽占用（max=3）→ 全月卡按 idx 升序压缩到 0..n-1 后在 rank 位插入（整体重排）；
 * - 真满 4 张（count=4）：ValidationError 400。
 * keys = 全部将变化的槽位（旧槽 + 新槽 + 落点 + 空洞）：写前/写后快照全覆盖，
 * undo 精确还原原槽与原数据（含压缩重排与空洞填补）。
 */
type HabitAddPlan = {
  newIdx: number;
  /** 既有卡迁移映射（from→to）；空 = 纯插入不动老行 */
  moves: { from: number; to: number }[];
  /** true = 全量重建（删光重插，压缩重排用）；false = 后缀 UPDATE +1 */
  renumber: boolean;
  /** 需进快照的全部槽位 idx（升序去重） */
  keys: number[];
};

function planHabitAdd(
  db: DatabaseSync,
  month: string,
  after?: number | null,
): HabitAddPlan {
  const rows = db
    .prepare('SELECT idx FROM habits WHERE month = ? ORDER BY idx ASC')
    .all(month) as { idx: number }[];
  const n = rows.length;
  if (n >= HABIT_MAX_CARDS) {
    throw new AppError(
      'ValidationError',
      `习惯卡片最多 ${HABIT_MAX_CARDS} 张，先删一张再加`,
    );
  }
  const used = new Set(rows.map((r) => r.idx));
  if (after === undefined) {
    // append：最小空闲槽（优先填空洞；n≤3 时 0..3 必有空位）
    let newIdx = 0;
    while (used.has(newIdx)) newIdx++;
    return { newIdx, moves: [], renumber: false, keys: [newIdx] };
  }
  let newIdx: number;
  let rankIdx: number;
  if (after === null) {
    newIdx = 0;
    rankIdx = 0;
  } else {
    if (!used.has(after)) throw new AppError('NotFound', 'after 指向的习惯卡片不存在');
    newIdx = after + 1; // 槽位语义：落在锚点下一槽（锚点不动）
    // 压缩语义：锚点名次 +1（重排后落在锚点之后）
    rankIdx = rows.filter((r) => r.idx <= after).length;
  }
  const max = rows[n - 1]?.idx ?? -1;
  if (max < HABIT_IDX_MAX) {
    if (!used.has(newIdx)) {
      // 落点本身是空洞 → 纯插入，任何老行不动（最小扰动）
      return { newIdx, moves: [], renumber: false, keys: [newIdx] };
    }
    // 后缀自然移位（目标 ≤ max+1 ≤ 3，不越界）；前缀与空洞不动
    const moves = rows
      .filter((r) => r.idx >= newIdx)
      .map((r) => ({ from: r.idx, to: r.idx + 1 }));
    const keys: number[] = [];
    for (let i = newIdx; i <= max + 1; i++) keys.push(i);
    return { newIdx, moves, renumber: false, keys };
  }
  // 尾槽占用：全量压缩重排（名次 k → k 或 k+1），结果 0..n（n≤3）
  newIdx = rankIdx;
  const moves: { from: number; to: number }[] = [];
  rows.forEach((r, k) => moves.push({ from: r.idx, to: k < newIdx ? k : k + 1 }));
  // [MonthUx-fixR9] 快照键 = 全部原槽 ∪ 全部新槽 ∪ 落点（union 后升序去重）：
  // 只记 0..n 会漏掉压缩后腾空的旧高位槽（如仅 idx3 有卡时 n=1，3 不在 0..1），
  // 该行被重排搬走却不在 change 记录里 → undo 无法还原，直接丢卡。
  const keySet = new Set<number>([newIdx]);
  for (const mv of moves) {
    keySet.add(mv.from);
    keySet.add(mv.to);
  }
  const keys = [...keySet].sort((a, b) => a - b);
  return { newIdx, moves, renumber: true, keys };
}

export const habitAdd: OpHandler<OpOf<'habit.add'>> = {
  touches: (op, db) => {
    const { keys } = planHabitAdd(db, op.month, op.after);
    return keys.map((i) => keyOf('habits', [op.month, i]));
  },
  apply: (op, db, now) => {
    const plan = planHabitAdd(db, op.month, op.after);
    if (plan.renumber) {
      const full = db
        .prepare('SELECT idx, name, checked FROM habits WHERE month = ? ORDER BY idx ASC')
        .all(op.month) as { idx: number; name: string; checked: string }[];
      db.prepare('DELETE FROM habits WHERE month = ?').run(op.month);
      const ins = db.prepare(
        'INSERT INTO habits(month, idx, name, checked, updated_at) VALUES (?, ?, ?, ?, ?)',
      );
      for (const mv of plan.moves) {
        const r = full.find((x) => x.idx === mv.from)!;
        ins.run(op.month, mv.to, r.name, r.checked, now);
      }
      ins.run(op.month, plan.newIdx, normalizeSingleLine(op.name ?? ''), '[]', now);
      return;
    }
    // 后缀从大到小逐个 +1，避开 PK 瞬时冲突
    const upd = db.prepare(
      'UPDATE habits SET idx = ?, updated_at = ? WHERE month = ? AND idx = ?',
    );
    for (const mv of [...plan.moves].sort((a, b) => b.from - a.from))
      upd.run(mv.to, now, op.month, mv.from);
    db.prepare(
      'INSERT INTO habits(month, idx, name, checked, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(op.month, plan.newIdx, normalizeSingleLine(op.name ?? ''), '[]', now);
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
