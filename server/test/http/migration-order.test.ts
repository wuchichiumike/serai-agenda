/**
 * Phase 4 验收补刀（captain 要点 5）：002 迁移（proposals.summary）序号执行。
 * persona 功能后追加 003：v1 老库需补跑 002+003 两步；v2 库只补 003。
 * [Chat-new] 追加 004（agent_conversations.archived_at）：各版本老库补齐到 v4。
 * （main.ts 的 pre-migrate 备份门：existed && pendingMigrationCount>0 → backupNow，
 *   本测试同时钉住 pendingMigrationCount 在 v1 库上 =3 的判定。）
 */

import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { currentVersion, pendingMigrationCount, runMigrations } from '../../src/db/migrate.js';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

describe('002/003/004 迁移顺序与幂等（docs/05 db/migrate.ts）', () => {
  it('v1 老库 → 补跑 002+003+004 → summary 列、agent_persona 表、archived_at 列存在 → 重放零操作', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    // 只应用 001：模拟 Phase 4 之前的线上库（001 自带 schema_version=1）
    db.exec(readFileSync(path.join(MIGRATIONS, '001_init.sql'), 'utf8'));
    expect(currentVersion(db)).toBe(1);
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(3); // pre-migrate 备份门为真

    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 1, to: 4 });
    const cols = db.prepare('PRAGMA table_info(proposals)').all() as { name: string }[];
    expect(cols.map((c) => c.name)).toContain('summary');
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()).toEqual({ value: '4' });

    // 幂等重放
    const r2 = runMigrations(db, MIGRATIONS);
    expect(r2).toEqual({ from: 4, to: 4 });
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(0);
    db.close();
  });

  it('003 迁移：v2 库 → 补跑 003+004 → agent_persona 单行约束生效 → 重放零操作', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    db.exec(readFileSync(path.join(MIGRATIONS, '001_init.sql'), 'utf8'));
    db.exec(readFileSync(path.join(MIGRATIONS, '002_proposal_summary.sql'), 'utf8'));
    db.prepare("UPDATE meta SET value='2' WHERE key='schema_version'").run();
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(2);

    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 2, to: 4 });
    const cols = db.prepare('PRAGMA table_info(agent_persona)').all() as { name: string }[];
    expect(cols.map((c) => c.name)).toEqual(['id', 'name', 'notes', 'updated_at']);
    // 单行约束：id 必须是 'default'
    db.prepare("INSERT INTO agent_persona(id, name, notes, updated_at) VALUES ('default', '', '', 1)").run();
    expect(() =>
      db.prepare("INSERT INTO agent_persona(id, name, notes, updated_at) VALUES ('x', '', '', 1)").run(),
    ).toThrow();
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 4, to: 4 });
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
    expect(pendingMigrationCount(db, MIGRATIONS)).toBe(1);

    const r = runMigrations(db, MIGRATIONS);
    expect(r).toEqual({ from: 3, to: 4 });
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
    expect(runMigrations(db, MIGRATIONS)).toEqual({ from: 4, to: 4 });
    db.close();
  });
});
