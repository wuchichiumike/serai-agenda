/**
 * Phase 4 验收补刀（captain 要点 5）：002 迁移（proposals.summary）序号执行。
 * persona 功能后追加 003：v1 老库需补跑 002+003 两步；v2 库只补 003。
 * [Chat-new] 追加 004（agent_conversations.archived_at）：各版本老库补齐到 v4。
 * [Movie-card] 追加 005（movies.released/note）：各版本老库补齐到 v5。
 * [Project-v2 p1] 追加 006（project_groups + project_items 去 CHECK + 组回填）：补齐到 v6。
 * [Project-v3] 追加 007（清理 create 预插空行）：补齐到 v7。
 * [Project-v4] 追加 008（每组补齐 idx 0/1/2 空条目行，恢复实项）：补齐到 v8。
 * [MonthUx] 追加 009（无 todos 的既有月份补 3 空行）+ 010（habits CHECK 0..3 重建）：补齐到 v10。
 * [MonthUx-fixR1] 追加 011（已物化且零 habits 的月份补 idx0 默认真实行）：补齐到 v11。
 * [MonthUx-fixR3] 追加 012（seeded_months 标记表 + 全部既有月份补到 ≥3 todos / ≥1 habit + 写标记）：补齐到 v12。
 * （main.ts 的 pre-migrate 备份门：existed && pendingMigrationCount>0 → backupNow，
 *   本测试同时钉住 pendingMigrationCount 在 v1 库上 =4 的判定。）
 */

import { mkdtempSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { currentVersion, pendingMigrationCount, runMigrations } from '../../src/db/migrate.js';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

describe('002–012 迁移顺序与幂等（docs/05 db/migrate.ts）', () => {
  it('v1 老库 → 补跑 002–008 → summary 列、agent_persona 表、archived_at 列存在 → 重放零操作', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    // 只应用 001：模拟 Phase 4 之前的线上库（001 自带 schema_version=1）
    db.exec(readFileSync(path.join(MIGRATIONS, '001_init.sql'), 'utf8'));
    expect(currentVersion(db)).toBe(1);
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(11); // pre-migrate 备份门为真

    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 1, to: 12 });
    const cols = db.prepare('PRAGMA table_info(proposals)').all() as { name: string }[];
    expect(cols.map((c) => c.name)).toContain('summary');
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()).toEqual({ value: '12' });

    // 幂等重放
    const r2 = runMigrations(db, MIGRATIONS);
    expect(r2).toEqual({ from: 12, to: 12 });
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(0);
    db.close();
  });

  it('003 迁移：v2 库 → 补跑 003–008 → agent_persona 单行约束生效 → 重放零操作', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    db.exec(readFileSync(path.join(MIGRATIONS, '001_init.sql'), 'utf8'));
    db.exec(readFileSync(path.join(MIGRATIONS, '002_proposal_summary.sql'), 'utf8'));
    db.prepare("UPDATE meta SET value='2' WHERE key='schema_version'").run();
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(10);

    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 2, to: 12 });
    const cols = db.prepare('PRAGMA table_info(agent_persona)').all() as { name: string }[];
    expect(cols.map((c) => c.name)).toEqual(['id', 'name', 'notes', 'updated_at']);
    // 单行约束：id 必须是 'default'
    db.prepare("INSERT INTO agent_persona(id, name, notes, updated_at) VALUES ('default', '', '', 1)").run();
    expect(() =>
      db.prepare("INSERT INTO agent_persona(id, name, notes, updated_at) VALUES ('x', '', '', 1)").run(),
    ).toThrow();
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 12, to: 12 });
    db.close();
  });

  it('004 迁移：v3 库 → 补跑 004 → archived_at 可空列加到 agent_conversations → 重放零操作', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    for (const f of ['001_init.sql', '002_proposal_summary.sql', '003_agent_persona.sql'])
      db.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    db.prepare("UPDATE meta SET value='3' WHERE key='schema_version'").run();
    expect(currentVersion(db)).toBe(3);
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(9);

    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 3, to: 12 });
    const cols = db.prepare('PRAGMA table_info(agent_conversations)').all() as {
      name: string;
      notnull: number;
    }[];
    const archived = cols.find((c) => c.name === 'archived_at');
    expect(archived).toBeDefined();
    expect(archived!.notnull).toBe(0); // 可空：空 = 活跃会话
    // 老行自动补 NULL，不破坏既有会话
    db.prepare(
      "INSERT INTO agent_conversations(id, created_at, updated_at, title) VALUES ('c1', 1, 1, '')",
    ).run();
    expect(
      db.prepare("SELECT archived_at FROM agent_conversations WHERE id='c1'").get(),
    ).toEqual({ archived_at: null });
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 12, to: 12 });
    db.close();
  });

  it('005 迁移：v4 库 → 补跑 005 → movies 加 released/note 非空默认空串列 → 重放零操作', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    for (const f of [
      '001_init.sql',
      '002_proposal_summary.sql',
      '003_agent_persona.sql',
      '004_agent_archive.sql',
    ])
      db.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    db.prepare("UPDATE meta SET value='4' WHERE key='schema_version'").run();
    expect(currentVersion(db)).toBe(4);
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(8);

    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 4, to: 12 });
    const cols = db.prepare('PRAGMA table_info(movies)').all() as {
      name: string;
      notnull: number;
      dflt_value: string | null;
    }[];
    expect(cols.map((c) => c.name)).toEqual([
      'id',
      'year',
      'title',
      'rate',
      'position',
      'updated_at',
      'released',
      'note',
    ]);
    for (const name of ['released', 'note']) {
      const col = cols.find((c) => c.name === name);
      expect(col).toBeDefined();
      expect(col!.notnull).toBe(1);
      expect(col!.dflt_value).toBe("''");
    }
    // 老行自动补 ''，不破坏既有电影
    db.prepare(
      "INSERT INTO movies(id, year, title, rate, position, updated_at) VALUES ('m1', 2026, '沙丘2', 4, 1, 1)",
    ).run();
    expect(
      db.prepare("SELECT released, note FROM movies WHERE id='m1'").get(),
    ).toEqual({ released: '', note: '' });
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 12, to: 12 });
    db.close();
  });

  it('006 迁移：v5 库 → 补跑 006 → project_groups 表 + items 去 CHECK + 组回填 → 重放零操作', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    for (const f of ['001_init.sql', '002_proposal_summary.sql', '003_agent_persona.sql', '004_agent_archive.sql', '005_movie_fields.sql'])
      db.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8'));
    db.prepare("UPDATE meta SET value='5' WHERE key='schema_version'").run();
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(7); // 006..012
    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 5, to: 12 });
    const cols = db.prepare('PRAGMA table_info(project_groups)').all() as { name: string }[];
    expect(cols.map((c) => c.name)).toEqual(['project_id', 'grp', 'title', 'updated_at']);
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 12, to: 12 });
    db.close();
  });

  it('007 迁移：v6 库 → 补跑 007 → 空条目行清、有文/有勾行保留 → 重放零操作', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-'));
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
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(6); // 007..012
    db.prepare(
      `INSERT INTO projects(id, title, priority, date, mood, goals, summary, week_mask, position, deleted_at, created_at, updated_at)
       VALUES ('p1', '项目', 'B', NULL, NULL, '', '', 0, 1, NULL, 1, 1)`,
    ).run();
    const ins = db.prepare(
      `INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES ('p1', ?, ?, ?, ?, 1)`,
    );
    ins.run(0, 0, '', 0); // 预插空行 → 清
    ins.run(0, 1, '写引言', 0); // 有文 → 留
    ins.run(0, 2, '', 1); // 有勾 → 留
    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 6, to: 12 });
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM project_items').get() as { n: number }).n,
    ).toBe(2);
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 12, to: 12 });
    db.close();
  });

  it('008 迁移：v7 库 → 补跑 008 → 每组补齐 idx 0/1/2 空行、有文行不动 → 重放零操作', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-'));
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
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(5);
    db.prepare(
      `INSERT INTO projects(id, title, priority, date, mood, goals, summary, week_mask, position, deleted_at, created_at, updated_at)
       VALUES ('p1', '项目', 'B', NULL, NULL, '', '', 0, 1, NULL, 1, 1)`,
    ).run();
    for (let g = 0; g < 3; g++)
      db.prepare(`INSERT INTO project_groups(project_id, grp, title, updated_at) VALUES ('p1', ?, '', 1)`).run(g);
    db.prepare(
      `INSERT INTO project_items(project_id, grp, idx, text, done, updated_at) VALUES ('p1', 0, 1, '写引言', 0, 1)`,
    ).run();
    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 7, to: 12 });
    // 组 0 补齐到 3 行（有文行原位保留），组 1/2 各补 3 空行
    const rows = db
      .prepare('SELECT grp, idx, text, done FROM project_items ORDER BY grp, idx')
      .all() as { grp: number; idx: number; text: string; done: number }[];
    expect(rows).toHaveLength(9);
    expect(rows.find((x) => x.grp === 0 && x.idx === 1)).toEqual({ grp: 0, idx: 1, text: '写引言', done: 0 });
    expect(rows.every((x) => x.grp === 0 || (x.text === '' && x.done === 0))).toBe(true);
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 12, to: 12 });
    expect((db.prepare('SELECT COUNT(*) AS n FROM project_items').get() as { n: number }).n).toBe(9);
    db.close();
  });

  it('008 SQL 语句体逐字不变（[DefectFix-G6 P2-5] 红线：迁移已在生产库执行，注释可修、正文禁改，钉死防未来漂移）', () => {
    const sql = readFileSync(path.join(MIGRATIONS, '008_backfill_items.sql'), 'utf8');
    // 剥掉整行注释与空行，只留语句体（含缩进/换行逐字参与哈希）
    const body = sql
      .split('\n')
      .filter((l) => l.trim() !== '' && !l.trim().startsWith('--'))
      .join('\n');
    expect(createHash('sha256').update(body).digest('hex')).toBe(
      'a8f6c53075e29863a84f7768e88b44393f3d2c7b29a6ee54abd5035246fb6f24',
    );
  });
});
