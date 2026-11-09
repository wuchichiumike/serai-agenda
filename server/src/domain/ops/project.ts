/**
 * 项目 Op：project.create / patch / delete / unarchive / item
 * + [Project-v2 p1] hardDelete / group.add / group / item.add / item.remove
 * （docs/03 §2、docs/PROJECT-REDESIGN §二期增补）。
 */

import { normalizeSingleLine, normalizeText } from '@serai-agenda/shared';
import { AppError } from '../../errors.js';
import { positionAfter } from '../position.js';
import { keyOf, readRow, upsertMerged, type EntityKey, type Row } from './common.js';
import type { OpHandler, OpOf } from './types.js';

function projectTitle(row: Row | null): string {
  return row ? String(row['title'] ?? '') : '';
}

function assertLiveProject(db: Parameters<OpHandler['apply']>[1], id: string): Row {
  const row = readRow(db, keyOf('projects', [id]));
  if (!row || row['deleted_at'] !== null) throw new AppError('NotFound', '项目不存在');
  return row;
}

/** 某项目现有全部条目键 / 组键（hardDelete 快照用；FK 级联会连带删掉它们） */
function childKeysOf(
  db: Parameters<OpHandler['touches']>[1],
  id: string,
): { items: EntityKey[]; groups: EntityKey[] } {
  const items = (
    db.prepare('SELECT grp, idx FROM project_items WHERE project_id = ? ORDER BY grp, idx').all(id) as {
      grp: number;
      idx: number;
    }[]
  ).map((r) => keyOf('project_items', [id, r.grp, r.idx]));
  const groups = (
    db.prepare('SELECT grp FROM project_groups WHERE project_id = ? ORDER BY grp').all(id) as {
      grp: number;
    }[]
  ).map((r) => keyOf('project_groups', [id, r.grp]));
  return { items, groups };
}

function nextGrp(db: Parameters<OpHandler['apply']>[1], projectId: string): number {
  const r = db
    .prepare('SELECT COALESCE(MAX(grp), -1) + 1 AS n FROM project_groups WHERE project_id = ?')
    .get(projectId) as { n: number };
  return Number(r.n);
}

function nextIdx(db: Parameters<OpHandler['apply']>[1], projectId: string, grp: number): number {
  const r = db
    .prepare(
      'SELECT COALESCE(MAX(idx), -1) + 1 AS n FROM project_items WHERE project_id = ? AND grp = ?',
    )
    .get(projectId, grp) as { n: number };
  return Number(r.n);
}

/**
 * [Project-v4] 新建 = 3 组 × 3 条（9 行 items + 3 行 groups，空行是真实数据行）。
 * 恢复 v2 形态（v3 的「0 条目 + ghost 虚行」按用户要求反转）；
 * 进度规则保留 v3 口径：未写入内容的条目不显示进度方框（前端 written 过滤）。
 */
export const projectCreate: OpHandler<OpOf<'project.create'>> = {
  touches: (op) => {
    const keys = [keyOf('projects', [op.id!])];
    for (let g = 0; g < 3; g++) {
      keys.push(keyOf('project_groups', [op.id!, g]));
      for (let i = 0; i < 3; i++) keys.push(keyOf('project_items', [op.id!, g, i]));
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
    const insG = db.prepare(
      'INSERT INTO project_groups(project_id, grp, title, updated_at) VALUES (?, ?, ?, ?)',
    );
    const ins = db.prepare(
      'INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES (?, ?, ?, ?, 0, ?)',
    );
    for (let g = 0; g < 3; g++) {
      insG.run(op.id!, g, '', now);
      for (let i = 0; i < 3; i++) ins.run(op.id!, g, i, '', now);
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

/**
 * [Project-v2] 真删除：物理删 projects 行（FK 级联删 project_items / project_groups）。
 * touches 带全部子行键 → 写前快照完整；undo 由 restoreOrder 先还父行再还子行。
 * 行不存在：NotFound；未软删也可直接删（不做前置要求）。
 */
export const projectHardDelete: OpHandler<OpOf<'project.hardDelete'>> = {
  touches: (op, db) => {
    const { items, groups } = childKeysOf(db, op.id);
    return [keyOf('projects', [op.id]), ...items, ...groups];
  },
  apply: (op, db) => {
    const row = readRow(db, keyOf('projects', [op.id]));
    if (!row) throw new AppError('NotFound', '项目不存在');
    db.prepare('DELETE FROM projects WHERE id = ?').run(op.id);
  },
  preview: (op, db) => {
    const cur = readRow(db, keyOf('projects', [op.id]));
    return {
      kind: 'del',
      label: `彻底删除项目《${projectTitle(cur)}》`,
    };
  },
};

/** 更新已有条目行（[Project-v2] grp/idx 放开；行不存在不新建 —— 建行走 item.add） */
export const projectItem: OpHandler<OpOf<'project.item'>> = {
  touches: (op) => [keyOf('project_items', [op.projectId, op.grp, op.idx])],
  apply: (op, db, now) => {
    assertLiveProject(db, op.projectId);
    const key = keyOf('project_items', [op.projectId, op.grp, op.idx]);
    if (!readRow(db, key)) throw new AppError('NotFound', '条目不存在');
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

/** 组内追加条目：idx = max+1 插行；组不存在：NotFound */
export const projectItemAdd: OpHandler<OpOf<'project.item.add'>> = {
  touches: (op, db) => [
    keyOf('project_items', [op.projectId, op.grp, nextIdx(db, op.projectId, op.grp)]),
  ],
  apply: (op, db, now) => {
    assertLiveProject(db, op.projectId);
    const g = db
      .prepare('SELECT 1 AS ok FROM project_groups WHERE project_id = ? AND grp = ?')
      .get(op.projectId, op.grp);
    if (!g) throw new AppError('NotFound', '分组不存在');
    const idx = nextIdx(db, op.projectId, op.grp);
    db.prepare(
      'INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(
      op.projectId,
      op.grp,
      idx,
      normalizeSingleLine(op.text ?? ''),
      op.done ? 1 : 0,
      now,
    );
  },
  preview: (op, db) => {
    const proj = readRow(db, keyOf('projects', [op.projectId]));
    const idx = nextIdx(db, op.projectId, op.grp);
    return {
      kind: 'add',
      label: `项目《${projectTitle(proj)}》 ${op.grp + 1}-${idx + 1}`,
      after: normalizeSingleLine(op.text ?? '') || undefined,
    };
  },
};

/** 删条目行：不重排，允许空洞；行不存在：NotFound */
export const projectItemRemove: OpHandler<OpOf<'project.item.remove'>> = {
  touches: (op) => [keyOf('project_items', [op.projectId, op.grp, op.idx])],
  apply: (op, db) => {
    assertLiveProject(db, op.projectId);
    const key = keyOf('project_items', [op.projectId, op.grp, op.idx]);
    if (!readRow(db, key)) throw new AppError('NotFound', '条目不存在');
    db.prepare(
      'DELETE FROM project_items WHERE project_id = ? AND grp = ? AND idx = ?',
    ).run(op.projectId, op.grp, op.idx);
  },
  preview: (op, db) => {
    const proj = readRow(db, keyOf('projects', [op.projectId]));
    const cur = readRow(db, keyOf('project_items', [op.projectId, op.grp, op.idx]));
    return {
      kind: 'del',
      label: `项目《${projectTitle(proj)}》 ${op.grp + 1}-${op.idx + 1}`,
      before: cur ? String(cur['text']) : undefined,
    };
  },
};

/** 新组：grp = max+1，只插组行；标题为空串（前端显示「第N组」） */
export const projectGroupAdd: OpHandler<OpOf<'project.group.add'>> = {
  touches: (op, db) => [keyOf('project_groups', [op.projectId, nextGrp(db, op.projectId)])],
  apply: (op, db, now) => {
    assertLiveProject(db, op.projectId);
    const grp = nextGrp(db, op.projectId);
    db.prepare(
      'INSERT INTO project_groups(project_id, grp, title, updated_at) VALUES (?, ?, ?, ?)',
    ).run(op.projectId, grp, '', now);
  },
  preview: (op, db) => {
    const proj = readRow(db, keyOf('projects', [op.projectId]));
    const grp = nextGrp(db, op.projectId);
    return {
      kind: 'add',
      label: `项目《${projectTitle(proj)}》 分组`,
      after: `第${grp + 1}组`,
    };
  },
};

/** 组小标题（LEN_SHORT）；组行不存在：NotFound */
export const projectGroup: OpHandler<OpOf<'project.group'>> = {
  touches: (op) => [keyOf('project_groups', [op.projectId, op.grp])],
  apply: (op, db, now) => {
    assertLiveProject(db, op.projectId);
    const key = keyOf('project_groups', [op.projectId, op.grp]);
    if (!readRow(db, key)) throw new AppError('NotFound', '分组不存在');
    upsertMerged(db, 'project_groups', [op.projectId, op.grp], { title: normalizeSingleLine(op.title) }, now);
  },
  preview: (op, db) => {
    const proj = readRow(db, keyOf('projects', [op.projectId]));
    const cur = readRow(db, keyOf('project_groups', [op.projectId, op.grp]));
    return {
      kind: 'mod',
      label: `项目《${projectTitle(proj)}》 第${op.grp + 1}组`,
      before: cur ? String(cur['title']) : undefined,
      after: normalizeSingleLine(op.title),
    };
  },
};
