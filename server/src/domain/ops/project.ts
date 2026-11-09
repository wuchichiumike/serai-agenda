/**
 * 项目 Op：project.create / patch / delete / item（docs/03 §2）。
 */

import { normalizeSingleLine, normalizeText } from '@serai-agenda/shared';
import { AppError } from '../../errors.js';
import { positionAfter } from '../position.js';
import { keyOf, readRow, upsertMerged, type Row } from './common.js';
import type { OpHandler, OpOf } from './types.js';

function projectTitle(row: Row | null): string {
  return row ? String(row['title'] ?? '') : '';
}

function assertLiveProject(db: Parameters<OpHandler['apply']>[1], id: string): Row {
  const row = readRow(db, keyOf('projects', [id]));
  if (!row || row['deleted_at'] !== null) throw new AppError('NotFound', '项目不存在');
  return row;
}

export const projectCreate: OpHandler<OpOf<'project.create'>> = {
  touches: (op) => {
    const keys = [keyOf('projects', [op.id!])];
    for (let g = 0; g < 3; g++) {
      for (let i = 0; i < 5; i++) keys.push(keyOf('project_items', [op.id!, g, i]));
    }
    return keys;
  },
  apply: (op, db, now) => {
    const key = keyOf('projects', [op.id!]);
    if (readRow(db, key)) throw new AppError('Conflict', 'id 已存在');
    const { position } = positionAfter(db, 'projects', {}, undefined);
    db.prepare(
      `INSERT INTO projects(id, title, priority, date, mood, goals, summary, week_mask, position, deleted_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, '', '', 0, ?, NULL, ?, ?)`,
    ).run(
      op.id!,
      normalizeSingleLine(op.title ?? ''),
      op.priority ?? 'B',
      op.date ?? null,
      position,
      now,
      now,
    );
    const ins = db.prepare(
      'INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES (?, ?, ?, ?, 0, ?)',
    );
    for (let g = 0; g < 3; g++) {
      for (let i = 0; i < 5; i++) ins.run(op.id!, g, i, '', now);
    }
  },
  preview: (op) => ({
    kind: 'add',
    label: `项目《${normalizeSingleLine(op.title ?? '') || '新项目'}》`,
    after: op.priority ? `Priority ${op.priority}` : undefined,
  }),
};

export const projectPatch: OpHandler<OpOf<'project.patch'>> = {
  touches: (op) => [keyOf('projects', [op.id])],
  apply: (op, db, now) => {
    assertLiveProject(db, op.id);
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.title !== undefined) patch['title'] = normalizeSingleLine(op.title);
    if (op.priority !== undefined) patch['priority'] = op.priority;
    if (op.date !== undefined) patch['date'] = op.date;
    if (op.mood !== undefined) patch['mood'] = op.mood;
    if (op.goals !== undefined) patch['goals'] = normalizeText(op.goals);
    if (op.summary !== undefined) patch['summary'] = normalizeText(op.summary);
    if (op.weekMask !== undefined) patch['week_mask'] = op.weekMask;
    upsertMerged(db, 'projects', [op.id], patch, now);
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('projects', [op.id]));
    const bits: string[] = [];
    if (op.title !== undefined) bits.push(`标题 → ${op.title}`);
    if (op.priority !== undefined) bits.push(`Priority ${op.priority}`);
    if (op.date !== undefined)
      bits.push(op.date === null ? '清空日期' : `日期 ${op.date}`);
    if (op.weekMask !== undefined) bits.push(`周计划掩码 ${op.weekMask}`);
    return {
      kind: 'mod',
      label: `项目《${projectTitle(cur)}》`,
      before: cur ? projectTitle(cur) : undefined,
      after: bits.join('，') || undefined,
    };
  },
};

export const projectDelete: OpHandler<OpOf<'project.delete'>> = {
  touches: (op) => [keyOf('projects', [op.id])],
  apply: (op, db, now) => {
    assertLiveProject(db, op.id);
    db.prepare('UPDATE projects SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
      now,
      now,
      op.id,
    );
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('projects', [op.id]));
    return {
      kind: 'del',
      label: `项目《${projectTitle(cur)}》`,
      before: projectTitle(cur),
    };
  },
};

/**
 * [Project-redesign p2] 恢复归档项目（清 deleted_at）。
 * 行不存在：NotFound；未删除：不写（快照指纹去重 → 自动 noop）。
 */
export const projectUnarchive: OpHandler<OpOf<'project.unarchive'>> = {
  touches: (op) => [keyOf('projects', [op.id])],
  apply: (op, db, now) => {
    const row = readRow(db, keyOf('projects', [op.id]));
    if (!row) throw new AppError('NotFound', '项目不存在');
    if (row['deleted_at'] === null) return;
    db.prepare('UPDATE projects SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(
      now,
      op.id,
    );
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('projects', [op.id]));
    return {
      kind: 'mod',
      label: `恢复项目《${projectTitle(cur)}》`,
    };
  },
};

export const projectItem: OpHandler<OpOf<'project.item'>> = {
  touches: (op) => [keyOf('project_items', [op.projectId, op.grp, op.idx])],
  apply: (op, db, now) => {
    assertLiveProject(db, op.projectId);
    const patch: Record<string, string | number | null | undefined> = {};
    if (op.text !== undefined) patch['text'] = normalizeSingleLine(op.text);
    if (op.done !== undefined) patch['done'] = op.done ? 1 : 0;
    upsertMerged(db, 'project_items', [op.projectId, op.grp, op.idx], patch, now);
  },
  preview: (op, db) => {
    const proj = readRow(db, keyOf('projects', [op.projectId]));
    const cur = readRow(db, keyOf('project_items', [op.projectId, op.grp, op.idx]));
    return {
      kind: 'mod',
      label: `项目《${projectTitle(proj)}》 ${op.grp + 1}-${op.idx + 1}`,
      before: cur ? String(cur['text']) : undefined,
      after: op.text !== undefined ? normalizeSingleLine(op.text) : op.done ? '✓' : '○',
    };
  },
};
