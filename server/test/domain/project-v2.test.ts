/**
 * [Project-v2 p1] 组模型放开 + 真删除：
 * 迁移 006 回填 / project.create 3×3+3 组 / group.add / group 标题 /
 * item.add 空洞语义 / item.remove / hardDelete 全链路（含 15 行老数据整案还原）/
 * getProject groups 视图 / summarize 文案 / scopes。
 */

import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { getProject, listProjects } from '../../src/query/project.js';
import { currentVersion, runMigrations } from '../../src/db/migrate.js';
import { dumpAll, makeCtx, meta, USER_ID, MIGRATIONS_DIR } from '../util.js';

const MIGRATIONS = MIGRATIONS_DIR;

function create(t: ReturnType<typeof makeCtx>, title = '论文投稿'): string {
  const r = applyOps(t.ctx, [{ op: 'project.create', title }], meta());
  return Object.values(r.created)[0]!;
}

describe('project.create（[Project-v2] 3 组 × 3 条）', () => {
  it('新项目恰好 3 个组行 + 9 个条目行', () => {
    const t = makeCtx();
    const id = create(t);
    expect(
      (db(t).prepare('SELECT COUNT(*) AS n FROM project_groups WHERE project_id = ?').get(id) as { n: number }).n,
    ).toBe(3);
    expect(
      (db(t).prepare('SELECT COUNT(*) AS n FROM project_items WHERE project_id = ?').get(id) as { n: number }).n,
    ).toBe(9);
    const p = getProject(t.db, id);
    expect(p.groups.map((g) => g.grp)).toEqual([0, 1, 2]);
    expect(p.groups[0]!.items.map((i) => i.idx)).toEqual([0, 1, 2]);
  });
});
function db(t: { db: DatabaseSync }): DatabaseSync {
  return t.db;
}

describe('project.group.add / project.group', () => {
  it('group.add 追加 grp=max+1，只插组行不带条目', () => {
    const t = makeCtx();
    const id = create(t);
    const r = applyOps(t.ctx, [{ op: 'project.group.add', projectId: id }], meta());
    expect(r.summary).toBe('项目《论文投稿》 分组 新增：第4组');
    const p = getProject(t.db, id);
    expect(p.groups.map((g) => g.grp)).toEqual([0, 1, 2, 3]);
    expect(p.groups[3]!.items).toEqual([]);
    expect(p.groups[3]!.title).toBe('');
  });

  it('组标题写入 + 撤销还原；组不存在 NotFound', () => {
    const t = makeCtx();
    const id = create(t);
    const r = applyOps(t.ctx, [{ op: 'project.group', projectId: id, grp: 1, title:  '进展记录' }], meta());
    expect(getProject(t.db, id).groups[1]!.title).toBe('进展记录');
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(getProject(t.db, id).groups[1]!.title).toBe('');
    expect(() =>
      applyOps(t.ctx, [{ op: 'project.group', projectId: id, grp: 9, title: 'x' }], meta()),
    ).toThrowError(/分组不存在/);
  });

  it('group.add 撤销：组行删除，项目其它数据无损', () => {
    const t = makeCtx();
    const id = create(t);
    applyOps(t.ctx, [{ op: 'project.item', projectId: id, grp: 0, idx: 0, text: '引言' }], meta());
    const before = dumpAll(t.db);
    const r = applyOps(t.ctx, [{ op: 'project.group.add', projectId: id }], meta());
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(before);
  });
});

describe('project.item.add / project.item.remove（空洞语义）', () => {
  it('item.add 追加 idx=max+1；remove 删行不重排，getProject 按 idx 升序跳过空洞', () => {
    const t = makeCtx();
    const id = create(t);
    applyOps(t.ctx, [{ op: 'project.item.add', projectId: id, grp: 0, text: '第四笔' }], meta());
    expect(getProject(t.db, id).groups[0]!.items.map((i) => i.idx)).toEqual([0, 1, 2, 3]);
    // 删中间行 → 空洞
    applyOps(t.ctx, [{ op: 'project.item.remove', projectId: id, grp: 0, idx: 1 }], meta());
    expect(getProject(t.db, id).groups[0]!.items.map((i) => i.idx)).toEqual([0, 2, 3]);
    // add 接最大值之后
    applyOps(t.ctx, [{ op: 'project.item.add', projectId: id, grp: 0, text: '第五笔' }], meta());
    expect(getProject(t.db, id).groups[0]!.items.map((i) => i.idx)).toEqual([0, 2, 3, 4]);
  });

  it('item.remove 行不存在 NotFound；新组 add 从 0 起', () => {
    const t = makeCtx();
    const id = create(t);
    expect(() =>
      applyOps(t.ctx, [{ op: 'project.item.remove', projectId: id, grp: 0, idx: 8 }], meta()),
    ).toThrowError(/条目不存在/);
    applyOps(t.ctx, [{ op: 'project.group.add', projectId: id }], meta());
    applyOps(t.ctx, [{ op: 'project.item.add', projectId: id, grp: 3, text: '新组首条' }], meta());
    expect(getProject(t.db, id).groups[3]!.items).toEqual([
      { grp: 3, idx: 0, text: '新组首条', done: false },
    ]);
  });

  it('item.add 到不存在的组 → NotFound；grp 超过旧 CHECK(2) 合法（迁移放开）', () => {
    const t = makeCtx();
    const id = create(t);
    expect(() =>
      applyOps(t.ctx, [{ op: 'project.item.add', projectId: id, grp: 7, text: 'x' }], meta()),
    ).toThrowError(/分组不存在/);
    applyOps(t.ctx, [{ op: 'project.group.add', projectId: id }], meta());
    applyOps(t.ctx, [{ op: 'project.group.add', projectId: id }], meta());
    applyOps(t.ctx, [{ op: 'project.group.add', projectId: id }], meta());
    applyOps(t.ctx, [{ op: 'project.group', projectId: id, grp: 5, title: '第六组' }], meta());
    applyOps(t.ctx, [{ op: 'project.item.add', projectId: id, grp: 5, text: '深组条目' }], meta());
    expect(getProject(t.db, id).groups[5]!.items[0]!.text).toBe('深组条目');
  });

  it('project.item 行不存在 → NotFound（建行走 item.add）', () => {
    const t = makeCtx();
    const id = create(t);
    expect(() =>
      applyOps(t.ctx, [{ op: 'project.item', projectId: id, grp: 0, idx: 9, text: 'x' }], meta()),
    ).toThrowError(/条目不存在/);
  });
});

describe('project.hardDelete（真删除 + 完整可逆）', () => {
  it('含 15 行老数据的项目：hardDelete 全表清空 → undo 逐行还原', () => {
    const t = makeCtx();
    const id = create(t, '老项目');
    // 模拟迁移前老数据：补到 3×5 = 15 行并逐行写入文本
    const ops = [];
    for (let g = 0; g < 3; g++)
      for (let i = 0; i < 5; i++)
        ops.push(
          ...(i < 3
            ? [{ op: 'project.item' as const, projectId: id, grp: g, idx: i, text: `条目${g}-${i}`, done: g === 0 && i === 0 }]
            : [{ op: 'project.item.add' as const, projectId: id, grp: g, text: `条目${g}-${i}`, done: g === 0 && i === 0 }]),
        );
    applyOps(t.ctx, ops, meta());
    const snap = dumpAll(t.db);
    expect(
      (t.db.prepare('SELECT COUNT(*) AS n FROM project_items WHERE project_id = ?').get(id) as { n: number }).n,
    ).toBe(15);

    const r = applyOps(t.ctx, [{ op: 'project.hardDelete', id }], meta());
    expect(r.summary).toBe('彻底删除项目《老项目》');
    expect(r.scopes).toContain(`project:${id}`);
    expect(r.scopes).toContain('projects');
    // 物理删除：父行与全部子行（FK 级联）都不在
    expect(t.db.prepare('SELECT * FROM projects WHERE id = ?').get(id)).toBeUndefined();
    expect(
      t.db.prepare('SELECT COUNT(*) AS n FROM project_items WHERE project_id = ?').get(id),
    ).toEqual({ n: 0 });
    expect(
      t.db.prepare('SELECT COUNT(*) AS n FROM project_groups WHERE project_id = ?').get(id),
    ).toEqual({ n: 0 });
    expect(listProjects(t.db).map((p) => p.id)).not.toContain(id);

    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(snap); // 项目 + 15 条目 + 3 组逐行一致
    const p = getProject(t.db, id);
    expect(p.groups[0]!.items.map((x) => x.text)).toEqual(['条目0-0', '条目0-1', '条目0-2', '条目0-3', '条目0-4']);
    expect(p.groups[0]!.items[0]!.done).toBe(true);
  });

  it('行不存在 → NotFound；未软删也可直接删；软删后 hardDelete 亦可', () => {
    const t = makeCtx();
    expect(() =>
      applyOps(t.ctx, [{ op: 'project.hardDelete', id: '3f2504e0-4f89-41d3-9a0c-42495f2b8a77' }], meta()),
    ).toThrowError(/项目不存在/);
    const id = create(t);
    expect(
      applyOps(t.ctx, [{ op: 'project.hardDelete', id }], meta()).changeId,
    ).not.toBeNull();
  });

  it('hardDelete 撤销链：撤销 hardDelete 后项目回到活跃列表（含归档态项目）', () => {
    const t = makeCtx();
    const id = create(t, '旧项目');
    applyOps(t.ctx, [{ op: 'project.delete', id }], meta());
    const r = applyOps(t.ctx, [{ op: 'project.hardDelete', id }], meta());
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(getProject(t.db, id).archived).toBe(true); // 回到软删态
  });
});

describe('迁移 006（v5 老库 → v6）', () => {
  it('老项目 15 行原样保留 + 回填组 0/1/2 + CHECK 放开', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig6-'));
    const file = path.join(dir, 'agenda.db');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys=ON;');
    for (const f of [
      '001_init.sql',
      '002_proposal_summary.sql',
      '003_agent_persona.sql',
      '004_agent_archive.sql',
      '005_movie_fields.sql',
    ])
      db.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    // 直接 exec 各迁移文件不写版本号（版本号由 runMigrations 维护），手工钉到 v5
    db.prepare("UPDATE meta SET value='5' WHERE key='schema_version'").run();
    expect(currentVersion(db)).toBe(5);
    // 老数据：1 个项目 + 15 行条目（老 CHECK 下合法坐标）
    db.prepare(
      `INSERT INTO projects(id, title, priority, date, mood, goals, summary, week_mask, position, deleted_at, created_at, updated_at)
       VALUES ('p1', '老项目', 'A', NULL, NULL, '', '', 0, 1, NULL, 1, 1)`,
    ).run();
    for (let g = 0; g < 3; g++)
      for (let i = 0; i < 5; i++)
        db.prepare(
          `INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES ('p1', ?, ?, ?, 0, 1)`,
        ).run(g, i, `老${g}-${i}`);

    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 5, to: 6 });
    // 15 行数据原样
    const rows = db
      .prepare('SELECT grp, idx, text FROM project_items WHERE project_id = ? ORDER BY grp, idx')
      .all('p1') as { grp: number; idx: number; text: string }[];
    expect(rows).toHaveLength(15);
    expect(rows[0]).toEqual({ grp: 0, idx: 0, text: '老0-0' });
    expect(rows[14]).toEqual({ grp: 2, idx: 4, text: '老2-4' });
    // 回填组 0/1/2，title 空串
    const gs = db.prepare('SELECT grp, title FROM project_groups WHERE project_id = ? ORDER BY grp').all('p1') as {
      grp: number;
      title: string;
    }[];
    expect(gs).toEqual([
      { grp: 0, title: '' },
      { grp: 1, title: '' },
      { grp: 2, title: '' },
    ]);
    // CHECK 放开：grp=7 / idx=9 可插
    db.prepare(
      `INSERT INTO project_groups(project_id, grp, title, updated_at) VALUES ('p1', 7, '', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES ('p1', 7, 9, '放开', 0, 1)`,
    ).run();
    expect(() =>
      db.prepare(
        `INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES ('p1', -1, 0, 'x', 0, 1)`,
      ).run(),
    ).toThrow();
    // FK 级联：删项目带走组与条目
    db.prepare('DELETE FROM projects WHERE id = ?').run('p1');
    expect(db.prepare('SELECT COUNT(*) AS n FROM project_items').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM project_groups').get()).toEqual({ n: 0 });
    // 幂等重放
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 6, to: 6 });
    db.close();
  });
});
