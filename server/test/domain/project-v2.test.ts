/**
 * [Project-v2 p1] 组模型放开 + 真删除：
 * 迁移 006 回填 / project.create 3×3+3 组（[Project-v4] 恢复 v2 预插）/ group.add /
 * group 标题 / item.add 空洞语义 / item.remove / hardDelete 全链路（含 15 行老数据整案还原）/
 * getProject groups 视图 / summarize 文案 / scopes。
 * [Project-v3] 迁移 007：清历史 create 预插的空行（有文/有勾行保留、幂等）——保留在链里。
 * [Project-v4] 迁移 008：每组补齐 idx 0/1/2 空条目行（有文行不动、幂等）；
 * 007 清空行 → 008 补齐基础行，净效果 = 每组至少含 idx 0/1/2 三行（历史 idx≥3
 * 非空行保留，组内可 >3 行）。
 */

import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { getProject, listProjects } from '../../src/query/project.js';
import { currentVersion, pendingMigrationCount, runMigrations } from '../../src/db/migrate.js';
import { dumpAll, makeCtx, meta, USER_ID, MIGRATIONS_DIR } from '../util.js';

const MIGRATIONS = MIGRATIONS_DIR;

function create(t: ReturnType<typeof makeCtx>, title = '论文投稿'): string {
  const r = applyOps(t.ctx, [{ op: 'project.create', title }], meta());
  return Object.values(r.created)[0]!;
}

describe('project.create（[Project-v4] 3 组 × 3 条）', () => {
  it('新项目恰好 3 个组行 + 9 个条目行（空行是真实数据行，ghost 虚行已移除）', () => {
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
    expect(p.groups[0]!.items.every((i) => i.text === '' && i.done === false)).toBe(true);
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
    // [Project-v4] create 预插 3 行（idx 0..2），add 从 max+1 起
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
    // [Project-v4] create 预插每组 idx 0..2 → 前 3 条走 project.item 写入，后 2 条 item.add 追加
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

describe('迁移 006（v5 老库 → v8 全链，006 段语义）', () => {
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

    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 5, to: 11 });
    // 15 行数据原样（007 只清空行，全有文本 → 保留；008 补齐 idx 0..2 全部已存在 → 零写入）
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
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 11, to: 11 });
    db.close();
  });
});

describe('迁移 008（[Project-v4] v7 库每组补齐 idx 0/1/2 空行）', () => {
  /** 造 v7 库：p1 三组（组0 有文行在 idx 4、组1 有勾行在 idx 1、组2 零行），p2 无组行 */
  function v7db(): DatabaseSync {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig8-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    for (const f of [
      '001_init.sql',
      '002_proposal_summary.sql',
      '003_agent_persona.sql',
      '004_agent_archive.sql',
      '005_movie_fields.sql',
      '006_project_groups.sql',
      '007_drop_empty_items.sql',
    ])
      db.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    db.prepare("UPDATE meta SET value='7' WHERE key='schema_version'").run();
    db.prepare(
      `INSERT INTO projects(id, title, priority, date, mood, goals, summary, week_mask, position, deleted_at, created_at, updated_at)
       VALUES ('p1', '项目甲', 'A', NULL, NULL, '', '', 0, 1, NULL, 1, 1),
              ('p2', '项目乙', 'B', NULL, NULL, '', '', 0, 2, NULL, 1, 1)`,
    ).run();
    for (let g = 0; g < 3; g++)
      db.prepare(`INSERT INTO project_groups(project_id, grp, title, updated_at) VALUES ('p1', ?, '', 1)`).run(g);
    const ins = db.prepare(
      `INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES ('p1', ?, ?, ?, ?, 1)`,
    );
    ins.run(0, 4, '交稿', 0); // 有文行（idx 在补位区外）→ 原样保留
    ins.run(1, 1, '', 1); // 有勾行 → 原样保留
    return db; // 组 2 = 0 行（v3 时代建组形状）
  }

  it('v7 库 → 补跑 008：每组补齐到含 idx 0/1/2，有文/有勾行零改动；无组项目不产行；重放零操作', () => {
    const db = v7db();
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(4);
    const before = db
      .prepare('SELECT grp, idx, text, done FROM project_items WHERE project_id = ? ORDER BY grp, idx')
      .all('p1') as { grp: number; idx: number; text: string; done: number }[];
    expect(before).toEqual([
      { grp: 0, idx: 4, text: '交稿', done: 0 },
      { grp: 1, idx: 1, text: '', done: 1 },
    ]);
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 7, to: 11 });
    const rows = db
      .prepare('SELECT grp, idx, text, done, updated_at FROM project_items WHERE project_id = ? ORDER BY grp, idx')
      .all('p1') as { grp: number; idx: number; text: string; done: number; updated_at: number }[];
    // 组0：idx0/1/2 补空行 + 原 idx4 有文行原样；组1：idx0/2 补空行 + 原 idx1 有勾行原样；组2：补 3 空行
    expect(rows).toEqual([
      { grp: 0, idx: 0, text: '', done: 0, updated_at: rows[0]!.updated_at },
      { grp: 0, idx: 1, text: '', done: 0, updated_at: rows[1]!.updated_at },
      { grp: 0, idx: 2, text: '', done: 0, updated_at: rows[2]!.updated_at },
      { grp: 0, idx: 4, text: '交稿', done: 0, updated_at: 1 }, // 原行 updated_at 未被触碰
      { grp: 1, idx: 0, text: '', done: 0, updated_at: rows[4]!.updated_at },
      { grp: 1, idx: 1, text: '', done: 1, updated_at: 1 }, // 有勾行原样
      { grp: 1, idx: 2, text: '', done: 0, updated_at: rows[6]!.updated_at },
      { grp: 2, idx: 0, text: '', done: 0, updated_at: rows[7]!.updated_at },
      { grp: 2, idx: 1, text: '', done: 0, updated_at: rows[8]!.updated_at },
      { grp: 2, idx: 2, text: '', done: 0, updated_at: rows[9]!.updated_at },
    ]);
    // 补位行时间戳 = 迁移执行时刻常量毫秒（非种子 1）
    expect(rows[0]!.updated_at).toBeGreaterThan(1);
    // p2 无组行 → 不产条目行
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM project_items WHERE project_id = 'p2'").get() as { n: number }).n,
    ).toBe(0);
    // 幂等重放
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 11, to: 11 });
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM project_items').get() as { n: number }).n,
    ).toBe(10);
    db.close();
  });
});

describe('迁移 007+008（v6 库 → v8：007 清空行 → 008 补齐每组 idx 0/1/2）', () => {
  /** 造一个 v6 库：1 个项目混合空行 / 空白文本行 / 有文行 / 有勾空文行 */
  function v6db(): DatabaseSync {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig7-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    for (const f of [
      '001_init.sql',
      '002_proposal_summary.sql',
      '003_agent_persona.sql',
      '004_agent_archive.sql',
      '005_movie_fields.sql',
      '006_project_groups.sql',
    ])
      db.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    db.prepare("UPDATE meta SET value='6' WHERE key='schema_version'").run();
    db.prepare(
      `INSERT INTO projects(id, title, priority, date, mood, goals, summary, week_mask, position, deleted_at, created_at, updated_at)
       VALUES ('p1', '老项目', 'A', NULL, NULL, '', '', 0, 1, NULL, 1, 1)`,
    ).run();
    // v6 库中该项目的 3 个组行（create 时代产物；007 不应触碰组表）
    for (let g = 0; g < 3; g++)
      db.prepare(`INSERT INTO project_groups(project_id, grp, title, updated_at) VALUES ('p1', ?, '', 1)`).run(g);
    const ins = db.prepare(
      `INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES ('p1', ?, ?, ?, ?, 1)`,
    );
    ins.run(0, 0, '', 0); // 历史 create 预插空行 → 删
    ins.run(0, 1, '   ', 0); // 纯空白（trim 后为空）→ 删
    ins.run(0, 2, '写引言', 0); // 有文本 → 保留
    ins.run(1, 0, '', 1); // 空文本但有勾选 → 保留
    ins.run(2, 0, '  交稿  ', 0); // 前后空白包裹的文本 → 保留
    return db;
  }

  it('v6 库 → 补跑 007+008：空行先清再有文/有勾行保留，008 补齐 idx 0/1/2（净效果每组恰好 3 行）；重放零操作', () => {
    const db = v6db();
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(5);
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 6, to: 11 });
    const rows = db
      .prepare('SELECT grp, idx, text, done FROM project_items WHERE project_id = ? ORDER BY grp, idx')
      .all('p1') as { grp: number; idx: number; text: string; done: number }[];
    // 007 清掉 (0,0,'') 与 (0,1,'   ')，保住有文/有勾 3 行；
    // 008 按 PK INSERT OR IGNORE 补齐每组 idx 0/1/2 → 每组恰好 3 行，有文行逐字不动
    expect(rows).toEqual([
      { grp: 0, idx: 0, text: '', done: 0 },
      { grp: 0, idx: 1, text: '', done: 0 },
      { grp: 0, idx: 2, text: '写引言', done: 0 },
      { grp: 1, idx: 0, text: '', done: 1 },
      { grp: 1, idx: 1, text: '', done: 0 },
      { grp: 1, idx: 2, text: '', done: 0 },
      { grp: 2, idx: 0, text: '  交稿  ', done: 0 },
      { grp: 2, idx: 1, text: '', done: 0 },
      { grp: 2, idx: 2, text: '', done: 0 },
    ]);
    // 组行不受影响
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM project_groups').get() as { n: number }).n,
    ).toBe(3);
    // 幂等重放
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 11, to: 11 });
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM project_items').get() as { n: number }).n,
    ).toBe(9);
    db.close();
  });

  it('[Project-v4] 新建项目：create 预插 3 组 × 3 条空行；item.add 追加 idx 3', () => {
    const t = makeCtx();
    const id = create(t);
    expect(
      (t.db.prepare('SELECT COUNT(*) AS n FROM project_items').get() as { n: number }).n,
    ).toBe(9);
    applyOps(t.ctx, [{ op: 'project.item.add', projectId: id, grp: 1, text: '第四条' }], meta());
    expect(getProject(t.db, id).groups[1]!.items.map((i) => i.idx)).toEqual([0, 1, 2, 3]);
    expect(getProject(t.db, id).groups[1]!.items[3]!.text).toBe('第四条');
  });
});
