/**
 * [MonthUx 需求①⑤] 月计划数据层：
 * ① TO DO 虚改实 —— 读取月视图时幂等物化（seedMonthOnRead + 迁移 009），
 *    months 行 = 已物化标记：重复 GET 不重复种，todo.delete 后不补种。
 * ⑤ 习惯卡片 —— Habit[] 动态数组、habit.add（append/insert + 上限 4）、
 *    habit.delete、undo 快照语义、迁移 010（CHECK 0..3，数据无损）。
 */

import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { currentVersion, runMigrations } from '../../src/db/migrate.js';
import { getMonthView, seedMonthOnRead } from '../../src/query/month.js';
import { AppError } from '../../src/errors.js';
import { dumpAll, makeCtx, meta, MIGRATIONS_DIR, T0, USER_ID } from '../util.js';
import { CSRF, makeApp } from '../http/util.js';

const M = '2026-11';

function todoCount(db: DatabaseSync, month: string): number {
  return (
    db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(month) as {
      c: number;
    }
  ).c;
}

describe('① 读取月视图幂等物化（seedMonthOnRead）', () => {
  it('新月份：建 months 行 + 3 条空 text 真实 todo（uuid、position 1/2/3 接续）', () => {
    const { db } = makeCtx();
    seedMonthOnRead(db, M, T0);
    const months = db.prepare('SELECT * FROM months WHERE month = ?').all(M);
    expect(months.length).toBe(1);
    const rows = db
      .prepare(
        'SELECT id, text, done, position, updated_at FROM todos WHERE month = ? ORDER BY position',
      )
      .all(M) as {
      id: string;
      text: string;
      done: number;
      position: number;
      updated_at: number;
    }[];
    expect(rows.length).toBe(3);
    expect(rows.map((r) => r.position)).toEqual([1, 2, 3]);
    for (const r of rows) {
      expect(
        z.uuid().safeParse(r.id).success,
        '种子 id 必须过 todo.patch 的 UUID 校验',
      ).toBe(true);
      expect(r.text).toBe('');
      expect(r.done).toBe(0);
      expect(r.updated_at).toBe(T0);
    }
  });

  it('重复调用幂等：第二次零写入（不重复种）', () => {
    const { db } = makeCtx();
    seedMonthOnRead(db, M, T0);
    const snap = dumpAll(db);
    seedMonthOnRead(db, M, T0 + 1000);
    expect(dumpAll(db)).toEqual(snap);
    expect(todoCount(db, M)).toBe(3);
  });

  it('已有 months 行（已物化标记）：补种不再发生，todo.delete 后不自动补', () => {
    const t = makeCtx();
    seedMonthOnRead(t.db, M, T0);
    // 删掉一条真实行
    const victim = t.db
      .prepare('SELECT id FROM todos WHERE month = ? LIMIT 1')
      .get(M) as { id: string };
    applyOps(t.ctx, [{ op: 'todo.delete', id: victim.id }], meta());
    expect(todoCount(t.db, M)).toBe(2);
    seedMonthOnRead(t.db, M, T0 + 5000);
    expect(todoCount(t.db, M)).toBe(2); // 尊重用户删除
  });

  it('有 todos 无 months 行：建行并补到 3（不足才补，position 接续）', () => {
    const { db } = makeCtx();
    db.prepare(
      'INSERT INTO todos(id, month, text, done, position, updated_at) VALUES (?, ?, ?, 0, 7, ?)',
    ).run('3f2504e0-4f89-41d3-9a0c-42495f2b8a77', M, '买纸', T0);
    seedMonthOnRead(db, M, T0 + 1);
    expect(db.prepare('SELECT 1 FROM months WHERE month = ?').get(M)).toBeTruthy();
    expect(todoCount(db, M)).toBe(3);
    const pos = (
      db
        .prepare('SELECT position FROM todos WHERE month = ? ORDER BY position')
        .all(M) as {
        position: number;
      }[]
    ).map((p) => p.position);
    expect(pos).toEqual([7, 8, 9]);
  });

  it('非法月份 → ValidationError', () => {
    const { db } = makeCtx();
    expect(() => seedMonthOnRead(db, '2026-13', T0)).toThrow(AppError);
  });

  it('HTTP：GET 两次 → 恒 3 条；todo.delete 后再 GET → 2 条不补种', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const get = async () => {
      const r = await a.inject({
        method: 'GET',
        url: `/api/months/${M}`,
        headers: { cookie },
      });
      expect(r.statusCode).toBe(200);
      return r.json() as { todos: { id: string }[]; habits: { idx: number }[] };
    };
    const v1 = await get();
    expect(v1.todos.length).toBe(3);
    const v2 = await get();
    expect(v2.todos.length).toBe(3);
    expect(v2.todos.map((t) => t.id).sort()).toEqual(v1.todos.map((t) => t.id).sort());
    const del = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [{ op: 'todo.delete', id: v1.todos[0]!.id }] },
    });
    expect(del.statusCode).toBe(200);
    const v3 = await get();
    expect(v3.todos.length).toBe(2);
    // 种子行可直接 patch（id 过 UUID 校验的端到端证明）
    const patch = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [{ op: 'todo.patch', id: v3.todos[0]!.id, text: '真实第一条' }] },
    });
    expect(patch.statusCode).toBe(200);
    await a.app.close();
  });

  it('物化不写 changes、不发 SSE（视图物化不是用户编辑）', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    await a.inject({ method: 'GET', url: `/api/months/${M}`, headers: { cookie } });
    expect(a.db.prepare('SELECT COUNT(*) AS c FROM changes').get()).toEqual({ c: 0 });
    expect(a.t.published.length).toBe(0);
    await a.app.close();
  });
});

describe('迁移 009：既有月份补 3 条空 todo', () => {
  function dbUpTo(version: number): DatabaseSync {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-009-'));
    const db = new DatabaseSync(path.join(dir, 'agenda.db'));
    db.exec('PRAGMA foreign_keys=ON;');
    const files = [
      '001_init.sql',
      '002_proposal_summary.sql',
      '003_agent_persona.sql',
      '004_agent_archive.sql',
      '005_movie_fields.sql',
      '006_project_groups.sql',
      '007_drop_empty_items.sql',
      '008_backfill_items.sql',
    ].slice(0, version);
    for (const f of files) db.exec(readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
    db.prepare("UPDATE meta SET value=? WHERE key='schema_version'").run(String(version));
    return db;
  }

  it('无 todos 的既有月份各补 3 条；有 todos 的月份不动；幂等', () => {
    const db = dbUpTo(8);
    db.prepare(
      "INSERT INTO months(month, rate, income, expense, balance, saving, updated_at) VALUES ('2026-10', 0, '', '', '', '', 1), ('2026-11', 0, '', '', '', '', 1)",
    ).run();
    db.prepare(
      "INSERT INTO todos(id, month, text, done, position, updated_at) VALUES ('3f2504e0-4f89-41d3-9a0c-42495f2b8a77', '2026-11', '已有任务', 0, 5, 1)",
    ).run();
    const r = runMigrations(db, MIGRATIONS_DIR);
    expect(r.to).toBeGreaterThanOrEqual(10);
    expect(todoCount(db, '2026-10')).toBe(3);
    expect(todoCount(db, '2026-11')).toBe(1); // 已有行：不补
    const ids = (db.prepare('SELECT id FROM todos').all() as { id: string }[]).map(
      (x) => x.id,
    );
    expect(new Set(ids).size).toBe(ids.length); // 合成 id 无碰撞
    for (const id of ids) expect(z.uuid().safeParse(id).success).toBe(true);
    const before = dumpAll(db);
    runMigrations(db, path.join(MIGRATIONS_DIR)); // 重放（版本号已到，不再执行）
    expect(dumpAll(db)).toEqual(before);
    db.close();
  });

  it('009 重放 SQL 本身幂等（NOT EXISTS 全假零写入）', () => {
    const db = dbUpTo(8);
    db.prepare(
      "INSERT INTO months(month, rate, income, expense, balance, saving, updated_at) VALUES ('2026-09', 0, '', '', '', '', 1)",
    ).run();
    const sql = readFileSync(path.join(MIGRATIONS_DIR, '009_seed_todos.sql'), 'utf8');
    db.exec(sql);
    expect(todoCount(db, '2026-09')).toBe(3);
    db.exec(sql);
    expect(todoCount(db, '2026-09')).toBe(3);
    db.close();
  });
});

describe('⑤ habit.add / habit.delete / 槽位放宽', () => {
  it('habit.add：空月 append idx0，再 add 递增；读取层按真实行返回', () => {
    const t = makeCtx();
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: '阅读' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M }], meta());
    const v = getMonthView(t.db, M);
    expect(v.habits.map((h) => [h.idx, h.name])).toEqual([
      [0, '阅读'],
      [1, ''],
    ]);
  });

  it('habit.add after=null 插最前，其余整体后移', () => {
    const t = makeCtx();
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'A' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'B' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'C', after: null }], meta());
    const rows = t.db
      .prepare('SELECT idx, name FROM habits WHERE month = ? ORDER BY idx')
      .all(M) as {
      idx: number;
      name: string;
    }[];
    expect(rows).toEqual([
      { idx: 0, name: 'C' },
      { idx: 1, name: 'A' },
      { idx: 2, name: 'B' },
    ]);
  });

  it('habit.add after=n 插在第 n 张后；锚点不存在 → NotFound', () => {
    const t = makeCtx();
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'A' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'B' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: '中', after: 0 }], meta());
    const names = (
      t.db.prepare('SELECT name FROM habits WHERE month = ? ORDER BY idx').all(M) as {
        name: string;
      }[]
    ).map((r) => r.name);
    expect(names).toEqual(['A', '中', 'B']);
    // 锚点 3 在 schema 范围内（0..3）但该槽位无卡 → NotFound
    expect(() =>
      applyOps(t.ctx, [{ op: 'habit.add', month: M, after: 3 }], meta()),
    ).toThrow(/不存在/);
    // 越界 after（>3）在 zod 层即 400
    expect(() =>
      applyOps(t.ctx, [{ op: 'habit.add', month: M, after: 5 }], meta()),
    ).toThrow(z.ZodError);
  });

  it('上限 4 张：第 5 张 ValidationError（可读文案），且不产生写入', () => {
    const t = makeCtx();
    for (let i = 0; i < 4; i++)
      applyOps(t.ctx, [{ op: 'habit.add', month: M, name: `习惯${i}` }], meta());
    const before = dumpAll(t.db);
    let err: unknown;
    try {
      applyOps(t.ctx, [{ op: 'habit.add', month: M, name: '第五张' }], meta());
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('ValidationError');
    expect((err as AppError).message).toContain('4');
    expect(dumpAll(t.db)).toEqual(before);
  });

  it('habit.patch / habit.check 接受 idx 2、3（0..3 放宽）', () => {
    const t = makeCtx();
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'A' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'B' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'C' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'D' }], meta());
    applyOps(t.ctx, [{ op: 'habit.patch', month: M, idx: 3, name: '改名' }], meta());
    applyOps(
      t.ctx,
      [{ op: 'habit.check', month: M, idx: 2, day: 11, checked: true }],
      meta(),
    );
    const v = getMonthView(t.db, M);
    expect(v.habits[3]?.name).toBe('改名');
    expect(v.habits[2]?.checked).toEqual([11]);
    // idx 4 越界 → 400
    expect(() =>
      applyOps(t.ctx, [{ op: 'habit.patch', month: M, idx: 4, name: 'x' }], meta()),
    ).toThrow(z.ZodError);
  });

  it('habit.delete：删真实行留空洞不重排；缺行 NotFound', () => {
    const t = makeCtx();
    for (const n of ['A', 'B', 'C'])
      applyOps(t.ctx, [{ op: 'habit.add', month: M, name: n }], meta());
    applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 1 }], meta());
    const rows = t.db
      .prepare('SELECT idx, name FROM habits WHERE month = ? ORDER BY idx')
      .all(M) as {
      idx: number;
      name: string;
    }[];
    expect(rows).toEqual([
      { idx: 0, name: 'A' },
      { idx: 2, name: 'C' },
    ]);
    // 读取层：真实行原样（空洞跳过），不合成
    expect(getMonthView(t.db, M).habits.map((h) => h.idx)).toEqual([0, 2]);
    expect(() =>
      applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 1 }], meta()),
    ).toThrow(/习惯卡片不存在/);
  });

  it('undo habit.add（含移位）：新行删除、移位卡恢复原位', () => {
    const t = makeCtx();
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'A' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'B' }], meta());
    const before = dumpAll(t.db);
    const r = applyOps(
      t.ctx,
      [{ op: 'habit.add', month: M, name: 'C', after: null }],
      meta(),
    );
    expect(r.changeId).not.toBeNull();
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(before);
  });

  it('undo habit.add（append）+ undo habit.delete（恢复行）', () => {
    const t = makeCtx();
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'A' }], meta());
    const b0 = dumpAll(t.db);
    const add = applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'B' }], meta());
    undoChange(t.ctx, add.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(b0);
    const b1 = dumpAll(t.db);
    const del = applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 0 }], meta());
    expect(getMonthView(t.db, M).habits.length).toBe(1); // 删光后读取层合成默认卡
    undoChange(t.ctx, del.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(b1);
  });

  it('读取层合成：无真实行 = 1 张 idx0 默认卡；仅 idx1 有真实行 = 原样返回该卡', () => {
    const t = makeCtx();
    let v = getMonthView(t.db, M);
    expect(v.habits).toEqual([{ month: M, idx: 0, name: '', checked: [] }]);
    // 既有 idx1 真实行（旧数据习惯B）保留显示，不补 idx0
    t.db
      .prepare(
        "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES (?, 1, '习惯B', '[3]', 1)",
      )
      .run(M);
    v = getMonthView(t.db, M);
    expect(v.habits.map((h) => [h.idx, h.name, h.checked])).toEqual([[1, '习惯B', [3]]]);
  });
});

describe('迁移 010：habits CHECK 0..3 重建，数据无损', () => {
  function dbUpTo8(): DatabaseSync {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-010-'));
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
      '008_backfill_items.sql',
    ])
      db.exec(readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
    db.prepare("UPDATE meta SET value='8' WHERE key='schema_version'").run();
    return db;
  }

  it('v8 老库 → 跑完迁移 → 习惯行原样（含 updated_at）、idx3 可写、idx4 拒绝', () => {
    const db = dbUpTo8();
    expect(currentVersion(db)).toBe(8);
    db.prepare(
      "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES ('2026-11', 0, '健身', '[1,2,3]', 111), ('2026-11', 1, '阅读', '[]', 222)",
    ).run();
    const r = runMigrations(db, MIGRATIONS_DIR);
    expect(r).toEqual({ from: 8, to: 10 });
    const rows = db.prepare('SELECT * FROM habits ORDER BY idx').all() as Record<
      string,
      unknown
    >[];
    expect(rows).toEqual([
      { month: '2026-11', idx: 0, name: '健身', checked: '[1,2,3]', updated_at: 111 },
      { month: '2026-11', idx: 1, name: '阅读', checked: '[]', updated_at: 222 },
    ]);
    db.prepare(
      "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES ('2026-11', 3, '早睡', '[]', 333)",
    ).run();
    expect(() =>
      db
        .prepare(
          "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES ('2026-11', 4, 'x', '[]', 444)",
        )
        .run(),
    ).toThrow(/CHECK constraint/i);
    db.close();
  });
});
