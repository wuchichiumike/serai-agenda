/**
 * Op handler 共用小工具：合并式 upsert、行读写、预览字段标签。
 */

import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { Op, OpPreview } from '@serai-agenda/shared';
import {
  TABLES,
  keyOf,
  readRow,
  restoreRow,
  type EntityKey,
  type Row,
  type TableName,
} from '../rows.js';

/** 各表除主键外的列默认值（docs/02 §1） */
const DEFAULTS: Partial<Record<TableName, Record<string, string | number | null>>> = {
  days: { grid: '', summary: '', mood: null, weather: null },
  months: { rate: 0, income: '', expense: '', balance: '', saving: '' },
  years: { plan_rate: 0, notes: '', sentence: '', moments: '', moments_rate: 0 },
  habits: { name: '', checked: '[]' },
  todos: { text: '', done: 0 },
  list_items: { text: '', city: '', done: 0 },
  readings: { title: '', author: '', rate: 0, note: '' },
  movies: { title: '', released: '', rate: 0, note: '' },
  projects: {
    title: '',
    priority: 'B',
    date: null,
    mood: null,
    goals: '',
    summary: '',
    week_mask: 0,
  },
  project_items: { text: '', done: 0 },
  slots: { text: '' },
};

/**
 * 读取现有行（没有则用默认值新建），覆盖 patch 里的列，整行写回，updated_at=now。
 * 只覆盖传入的字段（docs/03 §2 day.patch 语义）。
 */
export function upsertMerged(
  db: DatabaseSync,
  table: TableName,
  pkValues: (string | number)[],
  patch: Record<string, string | number | null | undefined>,
  now: number,
): EntityKey {
  const key = keyOf(table, pkValues);
  const existing = readRow(db, key);
  const row: Row = {};
  const defs = DEFAULTS[table] ?? {};
  const pkCols: readonly string[] = TABLES[table].pk;
  for (const col of TABLES[table].cols) {
    if (col in patch) {
      row[col] = patch[col] ?? null;
      continue;
    }
    const fromExisting = existing?.[col];
    if (fromExisting !== undefined) {
      row[col] = fromExisting;
      continue;
    }
    const d = defs[col];
    if (d !== undefined) {
      row[col] = d;
      continue;
    }
    const pi = pkCols.indexOf(col);
    row[col] = pi >= 0 ? (pkValues[pi] ?? null) : null;
  }
  restoreRow(db, key, row, now);
  return key;
}

export { readRow, restoreRow, keyOf };
export type { EntityKey, Row };

/** 把 positionAfter 重排波及的键与写前快照并入 extra（docs/03 §5） */
export function mergeExtra(
  extra: { keys: EntityKey[]; before: Record<EntityKey, Row | null> },
  keys: EntityKey[],
  before: Record<EntityKey, Row | null>,
): void {
  for (const k of keys) {
    if (!extra.keys.includes(k)) extra.keys.push(k);
  }
  for (const [k, v] of Object.entries(before)) {
    if (!(k in extra.before)) extra.before[k] = v;
  }
}

/** patch 类 Op 的通用预览：'11/9 今日小结：xxx' */
export function patchPreview(
  baseLabel: string,
  fields: { label: string; before?: string | null; after?: string | null }[],
): OpPreview {
  const first = fields[0];
  return {
    kind: 'mod',
    label: fields.length === 1 ? `${baseLabel} ${first!.label}` : baseLabel,
    before: fields
      .filter((f) => f.before)
      .map((f) => f.before)
      .join('；'),
    after: fields
      .filter((f) => f.after)
      .map((f) => f.after)
      .join('；'),
  };
}

/** 中文截断（预览文本太长时收尾省略号） */
export function clip(s: string, n = 60): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

/** 带可选 id 的新增类 Op（服务端需要为缺省 id 生成 uuid） */
const ADD_OPS = new Set<string>([
  'todo.add',
  'list.add',
  'reading.add',
  'movie.add',
  'project.create',
]);

/** 为带可选 id 的 add/create Op 预分配 uuid，使 touches() 的快照键可预测（docs/03 §3） */
export function preassignIds(ops: Op[], created: Record<string, string>): void {
  ops.forEach((op, i) => {
    if (ADD_OPS.has(op.op) && (op as { id?: string }).id === undefined) {
      const id = randomUUID();
      (op as { id?: string }).id = id;
      created[String(i)] = id;
    }
  });
}
