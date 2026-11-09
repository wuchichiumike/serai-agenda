/**
 * 年度 Op：year.patch / list.* / reading.* / movie.*（docs/03 §2）。
 */

import { normalizeSingleLine, normalizeText } from '@serai-agenda/shared';
import { AppError } from '../../errors.js';
import { positionAfter } from '../position.js';
import { keyOf, mergeExtra, readRow, upsertMerged, type Row } from './common.js';
import type { OpHandler, OpOf } from './types.js';

const YEAR_FIELDS = {
  plan_rate: 'Yearly Plan',
  notes: '点阵区',
  sentence: '给今年的一句话',
  moments: '难忘的瞬间',
  moments_rate: '瞬间评分',
} as const;

export const yearPatch: OpHandler<OpOf<'year.patch'>> = {
  touches: (op) => [keyOf('years', [op.year])],
  apply: (op, db, now) => {
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.planRate !== undefined) patch['plan_rate'] = op.planRate;
    if (op.momentsRate !== undefined) patch['moments_rate'] = op.momentsRate;
    if (op.notes !== undefined) patch['notes'] = normalizeText(op.notes);
    if (op.sentence !== undefined) patch['sentence'] = normalizeText(op.sentence);
    if (op.moments !== undefined) patch['moments'] = normalizeText(op.moments);
    upsertMerged(db, 'years', [op.year], patch, now);
  },
  preview: (op, db, _today) => {
    const cur = readRow(db, keyOf('years', [op.year]));
    const map: Record<string, keyof typeof YEAR_FIELDS> = {
      planRate: 'plan_rate',
      notes: 'notes',
      sentence: 'sentence',
      moments: 'moments',
      momentsRate: 'moments_rate',
    };
    const entry = Object.entries(map).find(([js]) => op[js as 'planRate'] !== undefined);
    const col = entry ? map[entry[0]]! : 'notes';
    return {
      kind: 'mod',
      label: `${op.year} 年 ${YEAR_FIELDS[col]}`,
      before: cur ? String(cur[col] ?? '') : '',
      after: entry ? String(op[entry[0] as 'planRate']) : undefined,
    };
  },
};

const LIST_NAMES: Record<string, string> = {
  wish: '愿望清单',
  travel: '想去的地方',
  shopping: '购物清单',
};

// —— list_items ——

export const listAdd: OpHandler<OpOf<'list.add'>> = {
  touches: (op) => [keyOf('list_items', [op.id!])],
  apply: (op, db, now, _created, extra) => {
    const key = keyOf('list_items', [op.id!]);
    if (readRow(db, key)) throw new AppError('Conflict', 'id 已存在');
    const { position, renumbered, renumberedBefore } = positionAfter(
      db,
      'list_items',
      { year: op.year, list: op.list },
      op.after,
    );
    mergeExtra(extra, renumbered, renumberedBefore);
    db.prepare(
      `INSERT INTO list_items(id, year, list, text, city, done, position, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      op.id!,
      op.year,
      op.list,
      normalizeSingleLine(op.text ?? ''),
      normalizeSingleLine(op.city ?? ''),
      op.done ? 1 : 0,
      position,
      now,
    );
  },
  preview: (op) => ({
    kind: 'add',
    label: `${op.year} 年${LIST_NAMES[op.list] ?? op.list}`,
    after: [normalizeSingleLine(op.city ?? ''), normalizeSingleLine(op.text ?? '')]
      .filter(Boolean)
      .join(' · '),
  }),
};

function listScope(row: Row): Record<string, unknown> {
  return { year: Number(row['year']), list: String(row['list']) };
}

export const listPatch: OpHandler<OpOf<'list.patch'>> = {
  touches: (op) => [keyOf('list_items', [op.id])],
  apply: (op, db, now) => {
    if (!readRow(db, keyOf('list_items', [op.id])))
      throw new AppError('NotFound', '条目不存在');
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.text !== undefined) patch['text'] = normalizeSingleLine(op.text);
    if (op.city !== undefined) patch['city'] = normalizeSingleLine(op.city);
    if (op.done !== undefined) patch['done'] = op.done ? 1 : 0;
    upsertMerged(db, 'list_items', [op.id], patch, now);
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('list_items', [op.id]));
    return {
      kind: 'mod',
      label: `${cur ? `${String(cur['year'])} 年${LIST_NAMES[String(cur['list'])] ?? ''}` : '年度清单'}`,
      before: cur ? String(cur['text'] || cur['city'] || '') : undefined,
      after:
        op.text !== undefined
          ? normalizeSingleLine(op.text)
          : op.city !== undefined
            ? normalizeSingleLine(op.city)
            : undefined,
    };
  },
};

export const listDelete: OpHandler<OpOf<'list.delete'>> = {
  touches: (op) => [keyOf('list_items', [op.id])],
  apply: (op, db) => {
    if (!readRow(db, keyOf('list_items', [op.id])))
      throw new AppError('NotFound', '条目不存在');
    db.prepare('DELETE FROM list_items WHERE id = ?').run(op.id);
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('list_items', [op.id]));
    return {
      kind: 'del',
      label: '年度清单',
      before: cur ? String(cur['text'] || cur['city']) : undefined,
    };
  },
};

export const listMove: OpHandler<OpOf<'list.move'>> = {
  touches: (op) => [keyOf('list_items', [op.id])],
  apply: (op, db, now, _created, extra) => {
    const cur = readRow(db, keyOf('list_items', [op.id]));
    if (!cur) throw new AppError('NotFound', '条目不存在');
    const { position, renumbered, renumberedBefore } = positionAfter(
      db,
      'list_items',
      listScope(cur),
      op.after,
    );
    mergeExtra(extra, renumbered, renumberedBefore);
    db.prepare('UPDATE list_items SET position = ?, updated_at = ? WHERE id = ?').run(
      position,
      now,
      op.id,
    );
  },
  preview: () => ({ kind: 'add', label: '调整顺序' }),
};

// —— readings ——

export const readingAdd: OpHandler<OpOf<'reading.add'>> = {
  touches: (op) => [keyOf('readings', [op.id!])],
  apply: (op, db, now, _created, extra) => {
    const key = keyOf('readings', [op.id!]);
    if (readRow(db, key)) throw new AppError('Conflict', 'id 已存在');
    const { position, renumbered, renumberedBefore } = positionAfter(
      db,
      'readings',
      { year: op.year },
      op.after,
    );
    mergeExtra(extra, renumbered, renumberedBefore);
    db.prepare(
      `INSERT INTO readings(id, year, title, author, rate, note, position, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      op.id!,
      op.year,
      normalizeSingleLine(op.title ?? ''),
      normalizeSingleLine(op.author ?? ''),
      op.rate ?? 0,
      normalizeText(op.note ?? ''),
      position,
      now,
    );
  },
  preview: (op) => ({
    kind: 'add',
    label: `${op.year} 年阅读`,
    after: normalizeSingleLine(op.title ?? ''),
  }),
};

export const readingPatch: OpHandler<OpOf<'reading.patch'>> = {
  touches: (op) => [keyOf('readings', [op.id])],
  apply: (op, db, now) => {
    if (!readRow(db, keyOf('readings', [op.id])))
      throw new AppError('NotFound', '书记录不存在');
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.title !== undefined) patch['title'] = normalizeSingleLine(op.title);
    if (op.author !== undefined) patch['author'] = normalizeSingleLine(op.author);
    if (op.rate !== undefined) patch['rate'] = op.rate;
    if (op.note !== undefined) patch['note'] = normalizeText(op.note);
    upsertMerged(db, 'readings', [op.id], patch, now);
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('readings', [op.id]));
    return {
      kind: 'mod',
      label: '阅读记录',
      before: cur ? String(cur['title']) : undefined,
      after: op.title !== undefined ? normalizeSingleLine(op.title) : undefined,
    };
  },
};

export const readingDelete: OpHandler<OpOf<'reading.delete'>> = {
  touches: (op) => [keyOf('readings', [op.id])],
  apply: (op, db) => {
    if (!readRow(db, keyOf('readings', [op.id])))
      throw new AppError('NotFound', '书记录不存在');
    db.prepare('DELETE FROM readings WHERE id = ?').run(op.id);
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('readings', [op.id]));
    return {
      kind: 'del',
      label: '阅读记录',
      before: cur ? String(cur['title']) : undefined,
    };
  },
};

// —— movies ——

export const movieAdd: OpHandler<OpOf<'movie.add'>> = {
  touches: (op) => [keyOf('movies', [op.id!])],
  apply: (op, db, now, _created, extra) => {
    const key = keyOf('movies', [op.id!]);
    if (readRow(db, key)) throw new AppError('Conflict', 'id 已存在');
    const { position, renumbered, renumberedBefore } = positionAfter(
      db,
      'movies',
      { year: op.year },
      op.after,
    );
    mergeExtra(extra, renumbered, renumberedBefore);
    db.prepare(
      `INSERT INTO movies(id, year, title, released, rate, note, position, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      op.id!,
      op.year,
      normalizeSingleLine(op.title ?? ''),
      normalizeSingleLine(op.released ?? ''),
      op.rate ?? 0,
      normalizeText(op.note ?? ''),
      position,
      now,
    );
  },
  preview: (op) => {
    const title = normalizeSingleLine(op.title ?? '');
    const released = normalizeSingleLine(op.released ?? '');
    return {
      kind: 'add',
      label: `${op.year} 年观影`,
      after: title && released ? `${title}(${released})` : title,
    };
  },
};

export const moviePatch: OpHandler<OpOf<'movie.patch'>> = {
  touches: (op) => [keyOf('movies', [op.id])],
  apply: (op, db, now) => {
    if (!readRow(db, keyOf('movies', [op.id])))
      throw new AppError('NotFound', '影片不存在');
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.title !== undefined) patch['title'] = normalizeSingleLine(op.title);
    if (op.released !== undefined)
      patch['released'] = normalizeSingleLine(op.released);
    if (op.rate !== undefined) patch['rate'] = op.rate;
    if (op.note !== undefined) patch['note'] = normalizeText(op.note);
    upsertMerged(db, 'movies', [op.id], patch, now);
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('movies', [op.id]));
    return {
      kind: 'mod',
      label: '观影记录',
      before: cur ? String(cur['title']) : undefined,
      after:
        op.title !== undefined
          ? normalizeSingleLine(op.title)
          : op.note !== undefined
            ? '观后感'
            : undefined,
    };
  },
};

export const movieDelete: OpHandler<OpOf<'movie.delete'>> = {
  touches: (op) => [keyOf('movies', [op.id])],
  apply: (op, db) => {
    if (!readRow(db, keyOf('movies', [op.id])))
      throw new AppError('NotFound', '影片不存在');
    db.prepare('DELETE FROM movies WHERE id = ?').run(op.id);
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('movies', [op.id]));
    return {
      kind: 'del',
      label: '观影记录',
      before: cur ? String(cur['title']) : undefined,
    };
  },
};
