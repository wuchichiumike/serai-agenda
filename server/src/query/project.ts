/**
 * 项目查询（docs/04 §3）。活跃列表过滤软删行；
 * [Project-redesign p2] 归档列表 = deleted_at IS NOT NULL（复用软删，无迁移）。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { Project, ProjectBrief, ProjectGroup, ProjectItem } from '@serai-agenda/shared';
import { AppError } from '../errors.js';

export function listProjects(
  db: DatabaseSync,
  opts: { archived: boolean } = { archived: false },
): ProjectBrief[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.priority, p.date,
              COALESCE(SUM(CASE WHEN trim(i.text) <> '' AND i.done = 1 THEN 1 ELSE 0 END), 0) AS doneCount,
              COALESCE(SUM(CASE WHEN trim(i.text) <> '' THEN 1 ELSE 0 END), 0) AS filledCount
       FROM projects p
       LEFT JOIN project_items i ON i.project_id = p.id
       WHERE p.deleted_at IS ${opts.archived ? 'NOT NULL' : 'NULL'}
       GROUP BY p.id
       ORDER BY p.position ASC`,
    )
    .all() as {
    id: string;
    title: string;
    priority: string;
    date: string | null;
    doneCount: number;
    filledCount: number;
  }[];
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    priority: r.priority as ProjectBrief['priority'],
    date: r.date,
    doneCount: Number(r.doneCount),
    filledCount: Number(r.filledCount),
  }));
}

export function getProject(db: DatabaseSync, id: string): Project {
  const p = db
    .prepare(
      'SELECT id, title, priority, date, mood, goals, summary, week_mask, position, deleted_at FROM projects WHERE id = ?',
    )
    .get(id) as
    | {
        id: string;
        title: string;
        priority: string;
        date: string | null;
        mood: number | null;
        goals: string;
        summary: string;
        week_mask: number;
        position: number;
        deleted_at: number | null;
      }
    | undefined;
  if (!p) throw new AppError('NotFound', '项目不存在');
  // [Project-v2] 组模型：groups = project_groups 行（grp 升序）+ 每组真实条目（idx 升序，空洞跳过）
  const groupRows = db
    .prepare('SELECT grp, title FROM project_groups WHERE project_id = ? ORDER BY grp')
    .all(id) as { grp: number; title: string }[];
  const itemRows = db
    .prepare('SELECT grp, idx, text, done FROM project_items WHERE project_id = ? ORDER BY grp, idx')
    .all(id) as { grp: number; idx: number; text: string; done: number }[];
  const byGrp = new Map<number, ProjectItem[]>();
  for (const r of itemRows) {
    const list = byGrp.get(r.grp) ?? [];
    list.push({ grp: r.grp, idx: r.idx, text: r.text, done: r.done === 1 });
    byGrp.set(r.grp, list);
  }
  const groups: ProjectGroup[] = groupRows.map((g) => ({
    grp: g.grp,
    title: g.title,
    items: byGrp.get(g.grp) ?? [],
  }));
  // 防御：孤儿条目（组行缺失，正常不发生）合成尾部组，不丢数据
  for (const [g, items] of byGrp) {
    if (!groups.some((x) => x.grp === g)) groups.push({ grp: g, title: '', items });
  }
  groups.sort((a, b) => a.grp - b.grp);
  return {
    id: p.id,
    title: p.title,
    priority: p.priority as Project['priority'],
    date: p.date,
    mood: p.mood,
    goals: p.goals,
    summary: p.summary,
    weekMask: p.week_mask,
    position: p.position,
    groups,
    // [Project-redesign p2] 归档项目可读（详情只读 + 恢复）；活跃项目不带此字段
    ...(p.deleted_at !== null ? { archived: true } : {}),
  };
}
