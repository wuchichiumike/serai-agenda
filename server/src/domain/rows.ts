/**
 * 表元数据驱动的快照 / 还原 / 指纹 / scopes（docs/05 domain/rows.ts、docs/02 §5）。
 * 列名只来自下面的常量表，不拼接任何外部输入；prepared statement 按表缓存。
 */

import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type EntityKey = string; // `表名:主键`，复合主键用 / 连接
export type Row = Record<string, string | number | null>;

type TableMeta = {
  pk: readonly string[];
  cols: readonly string[];
  /** 主键里需要转回 number 的列 */
  numericPk?: readonly string[];
};

export const TABLES = {
  days: {
    pk: ['date'],
    cols: ['date', 'grid', 'summary', 'mood', 'weather', 'updated_at'],
  },
  slots: {
    pk: ['date', 'hour'],
    cols: ['date', 'hour', 'text', 'updated_at'],
    numericPk: ['hour'],
  },
  months: {
    pk: ['month'],
    cols: ['month', 'rate', 'income', 'expense', 'balance', 'saving', 'updated_at'],
  },
  todos: { pk: ['id'], cols: ['id', 'month', 'text', 'done', 'position', 'updated_at'] },
  habits: {
    pk: ['month', 'idx'],
    cols: ['month', 'idx', 'name', 'checked', 'updated_at'],
    numericPk: ['idx'],
  },
  years: {
    pk: ['year'],
    cols: [
      'year',
      'plan_rate',
      'notes',
      'sentence',
      'moments',
      'moments_rate',
      'updated_at',
    ],
    numericPk: ['year'],
  },
  list_items: {
    pk: ['id'],
    cols: ['id', 'year', 'list', 'text', 'city', 'done', 'position', 'updated_at'],
  },
  readings: {
    pk: ['id'],
    cols: ['id', 'year', 'title', 'author', 'rate', 'note', 'position', 'updated_at'],
  },
  movies: {
    pk: ['id'],
    cols: ['id', 'year', 'title', 'released', 'rate', 'note', 'position', 'updated_at'],
  },
  projects: {
    pk: ['id'],
    cols: [
      'id',
      'title',
      'priority',
      'date',
      'mood',
      'goals',
      'summary',
      'week_mask',
      'position',
      'deleted_at',
      'created_at',
      'updated_at',
    ],
  },
  project_items: {
    pk: ['project_id', 'grp', 'idx'],
    cols: ['project_id', 'grp', 'idx', 'text', 'done', 'updated_at'],
    numericPk: ['grp', 'idx'],
  },
  project_groups: {
    pk: ['project_id', 'grp'],
    cols: ['project_id', 'grp', 'title', 'updated_at'],
    numericPk: ['grp'],
  },
} as const satisfies Record<string, TableMeta>;

export type TableName = keyof typeof TABLES;

export function isTableName(s: string): s is TableName {
  return Object.prototype.hasOwnProperty.call(TABLES, s);
}

export function keyOf(table: TableName, pkValues: unknown[]): EntityKey {
  return `${table}:${pkValues.join('/')}`;
}

export function parseKey(key: EntityKey): { table: TableName; pk: unknown[] } {
  const i = key.indexOf(':');
  if (i < 0) throw new Error(`bad entity key: ${key}`);
  const table = key.slice(0, i);
  if (!isTableName(table)) throw new Error(`bad entity key table: ${key}`);
  const meta: TableMeta = TABLES[table];
  const parts = key.slice(i + 1).split('/');
  if (parts.length !== meta.pk.length) throw new Error(`bad entity key: ${key}`);
  const pk = parts.map((p, idx) => {
    const col = meta.pk[idx] as string;
    return meta.numericPk && meta.numericPk.includes(col) ? Number(p) : p;
  });
  return { table, pk };
}

// —— prepared statement 缓存 ——

type StmtCache = {
  read: Map<TableName, ReturnType<DatabaseSync['prepare']>>;
  del: Map<TableName, ReturnType<DatabaseSync['prepare']>>;
  upsert: Map<TableName, ReturnType<DatabaseSync['prepare']>>;
};
const caches = new WeakMap<DatabaseSync, StmtCache>();

function stmts(db: DatabaseSync, table: TableName): StmtCache {
  let c = caches.get(db);
  if (!c) {
    c = { read: new Map(), del: new Map(), upsert: new Map() };
    caches.set(db, c);
  }
  const meta = TABLES[table];
  if (!c.read.has(table)) {
    c.read.set(
      table,
      db.prepare(`SELECT ${meta.cols.join(', ')} FROM ${table} WHERE ${pkWhere(meta)}`),
    );
  }
  if (!c.del.has(table)) {
    c.del.set(table, db.prepare(`DELETE FROM ${table} WHERE ${pkWhere(meta)}`));
  }
  if (!c.upsert.has(table)) {
    // 用 ON CONFLICT DO UPDATE 而不是 INSERT OR REPLACE：
    // REPLACE 会先 DELETE 触发行，级联删掉子表（project_items），破坏撤销语义。
    const ph = meta.cols.map(() => '?').join(', ');
    const pkCols: readonly string[] = meta.pk;
    const nonPk = meta.cols.filter((col) => !pkCols.includes(col));
    const setList = nonPk.map((col) => `${col} = excluded.${col}`).join(', ');
    c.upsert.set(
      table,
      db.prepare(
        `INSERT INTO ${table} (${meta.cols.join(', ')}) VALUES (${ph})
         ON CONFLICT (${meta.pk.join(', ')}) DO UPDATE SET ${setList}`,
      ),
    );
  }
  return c;
}

function pkWhere(meta: TableMeta): string {
  return meta.pk.map((p) => `${p} = ?`).join(' AND ');
}

export function readRow(db: DatabaseSync, key: EntityKey): Row | null {
  const { table, pk } = parseKey(key);
  const row = stmts(db, table)
    .read.get(table)!
    .get(...(pk as never[]));
  return (row as Row | undefined) ?? null;
}

/** null → DELETE；否则整行 UPSERT（ON CONFLICT DO UPDATE），updated_at = now */
export function restoreRow(
  db: DatabaseSync,
  key: EntityKey,
  row: Row | null,
  now: number,
): void {
  const { table, pk } = parseKey(key);
  const s = stmts(db, table);
  if (row === null) {
    s.del.get(table)!.run(...(pk as never[]));
    return;
  }
  const meta = TABLES[table];
  const values = meta.cols.map((col) => {
    if (col === 'updated_at') return now;
    const v = row[col];
    return v === undefined ? null : v;
  });
  s.upsert.get(table)!.run(...(values as never[]));
}

// —— 指纹（docs/02 §5）——

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const obj = v as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function fingerprint(row: Row | null): string {
  if (row === null) return 'absent';
  const slim: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (k !== 'updated_at') slim[k] = v;
  }
  return createHash('sha1')
    .update(stableStringify(slim), 'utf8')
    .digest('hex')
    .slice(0, 16);
}

// —— scopes（docs/03 §3）——

/**
 * 由实体键推出 scope。todos / list_items / readings / movies 的月份年份信息在行里，
 * 传 row（写后快照，删除时传写前快照）；缺 row 时尽量从键本身推。
 */
export function scopesOfKey(key: EntityKey, row: Row | null = null): string[] {
  const { table, pk } = parseKey(key);
  switch (table) {
    case 'days':
    case 'slots': {
      const date = String(pk[0]);
      return [`day:${date}`, `month:${date.slice(0, 7)}`];
    }
    case 'months':
    case 'habits':
      return [`month:${String(pk[0])}`];
    case 'todos': {
      const month = (row?.['month'] as string | undefined) ?? null;
      return month ? [`month:${month}`] : [];
    }
    case 'years':
      return [`year:${String(pk[0])}`];
    case 'list_items':
    case 'readings':
    case 'movies': {
      const y = row?.['year'];
      return y !== undefined && y !== null ? [`year:${String(y)}`] : [];
    }
    case 'projects':
      return [`project:${String(pk[0])}`, 'projects'];
    case 'project_items':
    case 'project_groups':
      return [`project:${String(pk[0])}`, 'projects'];
  }
}

/** 项目父表先恢复、子表后删除（FK 约束安全） */
export function restoreOrder(keys: EntityKey[]): EntityKey[] {
  const rank = (k: EntityKey): number => {
    const { table } = parseKey(k);
    return table === 'project_items' || table === 'project_groups' ? 1 : 0;
  };
  return [...keys].sort((a, b) => rank(a) - rank(b));
}

export function deleteOrder(keys: EntityKey[]): EntityKey[] {
  return restoreOrder(keys).reverse();
}
