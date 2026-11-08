/**
 * 位置计算（docs/03 §5、docs/05 domain/position.ts）。
 * position REAL：插中间取 (a+b)/2；追加 max+1；置顶 min-1；间距过小时整段重排。
 */

import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../errors.js';
import { keyOf, readRow, type EntityKey, type Row } from './rows.js';

export type PositionTable = 'todos' | 'list_items' | 'readings' | 'movies' | 'projects';

export type PositionResult = {
  position: number;
  /** 因间距过小被重排的行（需并入 touches） */
  renumbered: EntityKey[];
  /** 重排行的写前快照（applyOps 并入 before；未重排时为空对象） */
  renumberedBefore: Record<EntityKey, Row | null>;
};

const ID_OF: Record<PositionTable, string> = {
  todos: 'id',
  list_items: 'id',
  readings: 'id',
  movies: 'id',
  projects: 'id',
};

function scopeWhere(scope: Record<string, unknown>): { sql: string; values: unknown[] } {
  const parts: string[] = [];
  const values: unknown[] = [];
  for (const [k, v] of Object.entries(scope)) {
    parts.push(`${k} = ?`);
    values.push(v as never);
  }
  return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', values };
}

function rowsInScope(
  db: DatabaseSync,
  table: PositionTable,
  scope: Record<string, unknown>,
): { id: string; position: number }[] {
  const { sql, values } = scopeWhere(scope);
  return db
    .prepare(
      `SELECT ${ID_OF[table]} AS id, position FROM ${table} ${sql} ORDER BY position ASC`,
    )
    .all(...(values as never[])) as { id: string; position: number }[];
}

export function positionAfter(
  db: DatabaseSync,
  table: PositionTable,
  scope: Record<string, unknown>,
  after?: string | null,
): PositionResult {
  const rows = rowsInScope(db, table, scope);

  if (after === undefined) {
    const max = rows.length ? Math.max(...rows.map((r) => r.position)) : 0;
    return { position: rows.length ? max + 1 : 1, renumbered: [], renumberedBefore: {} };
  }
  if (after === null) {
    const min = rows.length ? Math.min(...rows.map((r) => r.position)) : 2;
    return { position: rows.length ? min - 1 : 1, renumbered: [], renumberedBefore: {} };
  }

  const idx = rows.findIndex((r) => r.id === after);
  if (idx < 0) throw new AppError('NotFound', 'after 指向的条目不存在');
  const a = rows[idx]!.position;
  const b = idx + 1 < rows.length ? rows[idx + 1]!.position : a + 2;
  if (b - a < 1e-9) {
    // 重排为 1,2,3…：先取写前快照，再更新（重排的行计入 touches，docs/03 §5）
    const renumbered: EntityKey[] = rows.map((r) => keyOf(table, [r.id]));
    const renumberedBefore: Record<EntityKey, Row | null> = {};
    for (const k of renumbered) renumberedBefore[k] = readRow(db, k);
    const upd = db.prepare(`UPDATE ${table} SET position = ? WHERE ${ID_OF[table]} = ?`);
    rows.forEach((r, i) => upd.run(i + 1, r.id));
    const rows2 = rowsInScope(db, table, scope);
    const idx2 = rows2.findIndex((r) => r.id === after);
    const a2 = rows2[idx2]!.position;
    const b2 = idx2 + 1 < rows2.length ? rows2[idx2 + 1]!.position : a2 + 2;
    return { position: (a2 + b2) / 2, renumbered, renumberedBefore };
  }
  return { position: (a + b) / 2, renumbered: [], renumberedBefore: {} };
}
