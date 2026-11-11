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
import { HABIT_MAX_CARDS } from '@serai-agenda/shared';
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
    // [fixR1] 同事务种入 idx0 默认习惯行
    expect(
      db
        .prepare('SELECT idx, name, checked, updated_at FROM habits WHERE month = ?')
        .all(M),
    ).toEqual([{ idx: 0, name: '', checked: '[]', updated_at: T0 }]);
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
    // 009 只补 0-todo 月；2026-11 的 1 条不被 009 动，链尾 012（fixR3）补到 3
    expect(todoCount(db, '2026-11')).toBe(3);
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
    expect(getMonthView(t.db, M).habits.length).toBe(0); // [fixR1] 全删后 0 张：读取层零合成
    undoChange(t.ctx, del.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(b1);
  });

  it('[fixR1] 读取层零合成：无行 = 0 张；seed 物化出 idx0 真实默认行；仅 idx1 有真实行 = 原样返回', () => {
    const t = makeCtx();
    let v = getMonthView(t.db, M);
    expect(v.habits).toEqual([]); // 未物化库直读：不再虚拟合成
    seedMonthOnRead(t.db, M, T0);
    v = getMonthView(t.db, M);
    expect(v.habits).toEqual([{ month: M, idx: 0, name: '', checked: [] }]);
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM habits WHERE month = ? AND idx = 0').get(M),
    ).toEqual({ c: 1 }); // 是真实行，不是读取层幻影
    // 仅 idx1 真实行的旧数据（无 months 行，未物化）：原样返回该卡，不补 idx0
    const t2 = makeCtx();
    t2.db
      .prepare(
        "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES (?, 1, '习惯B', '[3]', 1)",
      )
      .run(M);
    expect(getMonthView(t2.db, M).habits.map((h) => [h.idx, h.name, h.checked])).toEqual([
      [1, '习惯B', [3]],
    ]);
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
    expect(r).toEqual({ from: 8, to: 12 });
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

describe('[MonthUx-fixR1] R1 回归：默认卡实条化后 habit.add 不再互踩', () => {
  it('HTTP 闭环：新月 GET 1 张真实默认卡 → habit.add → 2 张（新卡 idx1）→ 连点至上限 4 → 第 5 张 400', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const get = async () => {
      const r = await a.inject({
        method: 'GET',
        url: `/api/months/${M}`,
        headers: { cookie },
      });
      expect(r.statusCode).toBe(200);
      return r.json() as { habits: { idx: number; name: string }[] };
    };
    const post = async (ops: unknown[]) =>
      a.inject({
        method: 'POST',
        url: '/api/ops',
        headers: { cookie, ...CSRF },
        payload: { ops },
      });
    // R1 现场：GET 显示 1 张（真实行）
    const v1 = await get();
    expect(v1.habits.map((h) => h.idx)).toEqual([0]);
    expect(
      a.db.prepare('SELECT COUNT(*) AS c FROM habits WHERE month = ?').get(M),
    ).toEqual({
      c: 1,
    });
    // 点「＋ 添加习惯」→ 必须出现第 2 张（新卡 idx1，不再顶掉默认卡）
    const add1 = await post([{ op: 'habit.add', month: M, name: '阅读' }]);
    expect(add1.statusCode).toBe(200);
    const v2 = await get();
    expect(v2.habits.map((h) => [h.idx, h.name])).toEqual([
      [0, ''],
      [1, '阅读'],
    ]);
    // 连续 add 至上限 4 张
    expect((await post([{ op: 'habit.add', month: M, name: 'C' }])).statusCode).toBe(200);
    expect((await post([{ op: 'habit.add', month: M, name: 'D' }])).statusCode).toBe(200);
    expect((await get()).habits.map((h) => h.idx)).toEqual([0, 1, 2, 3]);
    const over = await post([{ op: 'habit.add', month: M, name: 'E' }]);
    expect(over.statusCode).toBe(400);
    expect((over.json() as { error: { message: string } }).error.message).toContain('4');
    await a.app.close();
  });

  it('undo habit.add：回到 1 张默认卡（真实行完好）', async () => {
    const t = makeCtx();
    seedMonthOnRead(t.db, M, T0);
    const before = dumpAll(t.db);
    const r = applyOps(t.ctx, [{ op: 'habit.add', month: M, name: '阅读' }], meta());
    expect(getMonthView(t.db, M).habits.length).toBe(2);
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(before); // 默认 idx0 行原样保留
    expect(getMonthView(t.db, M).habits.map((h) => h.idx)).toEqual([0]);
  });

  it('habit.delete 全删 → 视图 0 张、不重排、GET 不重种（空洞/删除尊重语义）', async () => {
    const t = makeCtx();
    seedMonthOnRead(t.db, M, T0);
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'B' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'C' }], meta());
    applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 0 }], meta()); // 删默认卡
    expect(getMonthView(t.db, M).habits.map((h) => h.idx)).toEqual([1, 2]); // 不重排
    applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 1 }], meta());
    applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 2 }], meta());
    expect(getMonthView(t.db, M).habits).toEqual([]); // 0 张，不合成
    seedMonthOnRead(t.db, M, T0 + 60_000); // 再次 GET 物化：已物化标记 → 不重种
    expect(getMonthView(t.db, M).habits).toEqual([]);
    // 删空后 habit.add 从 idx0 重新开始
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: '新默认' }], meta());
    expect(getMonthView(t.db, M).habits.map((h) => [h.idx, h.name])).toEqual([
      [0, '新默认'],
    ]);
  });

  it('todo 实条行为不回归：同事务物化 3 todo + 1 habit，重复 GET 幂等', () => {
    const t = makeCtx();
    seedMonthOnRead(t.db, M, T0);
    const snap = dumpAll(t.db);
    seedMonthOnRead(t.db, M, T0 + 1000);
    expect(dumpAll(t.db)).toEqual(snap);
    expect(getMonthView(t.db, M).todos.length).toBe(3);
    expect(getMonthView(t.db, M).habits.length).toBe(1);
  });
});

describe('迁移 011：已物化且零 habits 的月份补 idx0 默认行', () => {
  function dbUpTo10(): DatabaseSync {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-011-'));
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
      '009_seed_todos.sql',
      '010_habit_slots.sql',
    ])
      db.exec(readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
    db.prepare("UPDATE meta SET value='10' WHERE key='schema_version'").run();
    return db;
  }

  it('months 行存在且零 habits → 补 1 条 idx0；有 habits（哪怕仅 idx1）→ 零触碰；幂等', () => {
    const db = dbUpTo10();
    db.prepare(
      `INSERT INTO months(month, rate, income, expense, balance, saving, updated_at)
       VALUES ('2026-10', 0, '', '', '', '', 1), ('2026-11', 0, '', '', '', '', 1)`,
    ).run();
    db.prepare(
      "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES ('2026-11', 1, '习惯B', '[3]', 2)",
    ).run();
    const r = runMigrations(db, MIGRATIONS_DIR);
    expect(r).toEqual({ from: 10, to: 12 });
    expect(
      db.prepare("SELECT idx, name, checked FROM habits WHERE month = '2026-10'").all(),
    ).toEqual([{ idx: 0, name: '', checked: '[]' }]);
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM habits WHERE month = '2026-11'").get(),
    ).toEqual({ c: 1 }); // 仅 idx1 的旧数据不被补种（有真实行 = 用户世界）
    const before = dumpAll(db);
    expect(runMigrations(db, MIGRATIONS_DIR)).toEqual({ from: 12, to: 12 });
    expect(dumpAll(db)).toEqual(before);
    db.close();
  });

  it('011 SQL 直接重放幂等（INSERT OR IGNORE 撞 PK 零写入）', () => {
    const db = dbUpTo10();
    db.prepare(
      "INSERT INTO months(month, rate, income, expense, balance, saving, updated_at) VALUES ('2026-12', 0, '', '', '', '', 1)",
    ).run();
    const sql = readFileSync(
      path.join(MIGRATIONS_DIR, '011_seed_habit_default.sql'),
      'utf8',
    );
    db.exec(sql);
    db.exec(sql);
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM habits WHERE month = '2026-12'").get(),
    ).toEqual({ c: 1 });
    db.close();
  });
});

describe('[MonthUx-fixR2] habit.add 有界落位：空洞填补与压缩重排，全程无 500', () => {
  /** 铺 {0,1,2,3} 满四张（A,B,C,D） */
  function full4(t: ReturnType<typeof makeCtx>) {
    for (const n of ['A', 'B', 'C', 'D'])
      applyOps(t.ctx, [{ op: 'habit.add', month: M, name: n }], meta());
  }
  const names = (t: ReturnType<typeof makeCtx>) =>
    (
      t.db
        .prepare('SELECT idx, name FROM habits WHERE month = ? ORDER BY idx')
        .all(M) as { idx: number; name: string }[]
    ).map((r) => [r.idx, r.name]);

  it('满四删非尾（idx1）→ habit.add 落最小空洞 idx1，视图 4 张；undo 还原 {0,2,3}', () => {
    const t = makeCtx();
    full4(t);
    applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 1 }], meta());
    const before = dumpAll(t.db);
    const r = applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'E' }], meta());
    expect(r.changeId).not.toBeNull(); // 200 语义：不抛、不越 CHECK
    expect(names(t)).toEqual([
      [0, 'A'],
      [1, 'E'],
      [2, 'C'],
      [3, 'D'],
    ]);
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db)).toEqual(before);
  });

  it('真满 4 张无空洞 → 400 ValidationError（非 500），零写入', () => {
    const t = makeCtx();
    full4(t);
    const before = dumpAll(t.db);
    let err: unknown;
    try {
      applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'E' }], meta());
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('ValidationError');
    expect(dumpAll(t.db)).toEqual(before);
  });

  it('after=null 尾槽占用（{0,2,3}）→ 全月压缩重排 0..3；undo 精确还原原槽与原数据', () => {
    const t = makeCtx();
    full4(t); // A@0,B@1,C@2,D@3
    applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 1 }], meta()); // {0,2,3}
    applyOps(
      t.ctx,
      [{ op: 'habit.check', month: M, idx: 2, day: 7, checked: true }],
      meta(),
    );
    const before = dumpAll(t.db);
    const r = applyOps(
      t.ctx,
      [{ op: 'habit.add', month: M, name: 'C', after: null }],
      meta(),
    );
    expect(names(t)).toEqual([
      [0, 'C'],
      [1, 'A'],
      [2, 'C'],
      [3, 'D'],
    ]);
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(
      dumpAll(t.db),
      '压缩重排的新旧槽全进快照：C 回 idx2 且 checked=[7]、idx3 空洞还原',
    ).toEqual(before);
  });

  it('after=n 尾槽占用（{0,2,3} after=2）→ 压缩后落在锚点之后；锚点保序', () => {
    const t = makeCtx();
    full4(t); // A,B,C,D
    applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 1 }], meta()); // {0,2,3}
    const before = dumpAll(t.db);
    const r = applyOps(
      t.ctx,
      [{ op: 'habit.add', month: M, name: '新', after: 2 }],
      meta(),
    );
    expect(r.changeId).not.toBeNull();
    expect(names(t)).toEqual([
      [0, 'A'],
      [1, 'C'],
      [2, '新'],
      [3, 'D'],
    ]);
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db), '压缩重排 + 新卡：undo 还原原槽 {0,2,3} 与原数据').toEqual(
      before,
    );
  });

  it('after=n 槽位语义：锚点不动，新卡落其后（{0,2} after=0 → 落 1，2 不动）', () => {
    const t = makeCtx();
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'A' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'B' }], meta());
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: 'B' }], meta()); // {0,1,2}
    applyOps(t.ctx, [{ op: 'habit.delete', month: M, idx: 1 }], meta()); // {0,2}
    applyOps(t.ctx, [{ op: 'habit.add', month: M, name: '中', after: 0 }], meta());
    expect(names(t)).toEqual([
      [0, 'A'],
      [1, '中'],
      [2, 'B'],
    ]);
  });

  it('HTTP：满四删非尾 → POST habit.add 200（非 500）→ GET 视图 4 张含新卡', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const post = async (ops: unknown[]) =>
      a.inject({
        method: 'POST',
        url: '/api/ops',
        headers: { cookie, ...CSRF },
        payload: { ops },
      });
    // GET 先物化：idx0 默认卡
    await a.inject({ method: 'GET', url: `/api/months/${M}`, headers: { cookie } });
    expect((await post([{ op: 'habit.add', month: M, name: 'A' }])).statusCode).toBe(200);
    expect((await post([{ op: 'habit.add', month: M, name: 'B' }])).statusCode).toBe(200);
    expect((await post([{ op: 'habit.add', month: M, name: 'C' }])).statusCode).toBe(200);
    // 满四张 {0:'',1:'A',2:'B',3:'C'}；删非尾 idx1（A）→ 空洞
    expect((await post([{ op: 'habit.delete', month: M, idx: 1 }])).statusCode).toBe(200);
    const add = await post([{ op: 'habit.add', month: M, name: 'D' }]);
    expect(add.statusCode, 'R2 现场：空洞存在时旧实现落 idx4 越 CHECK → 500').toBe(200);
    const v = (await (
      await a.inject({ method: 'GET', url: `/api/months/${M}`, headers: { cookie } })
    ).json()) as { habits: { idx: number; name: string }[] };
    expect(v.habits.map((h) => [h.idx, h.name])).toEqual([
      [0, ''],
      [1, 'D'],
      [2, 'B'],
      [3, 'C'],
    ]);
    await a.app.close();
  });
});

describe('[MonthUx-fixR3] seeded_months 标记：month.patch 先行与历史缺口月', () => {
  const M2 = '2026-12';
  const seeded = (db: DatabaseSync, month: string): boolean =>
    db.prepare('SELECT 1 FROM seeded_months WHERE month = ?').get(month) !== undefined;

  it('复现用例：未 GET 先 POST month.patch → 首 GET = rate 3 + 3 todo + 1 habit', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const patch = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [{ op: 'month.patch', month: M2, rate: 3 }] },
    });
    expect(patch.statusCode).toBe(200);
    // month.patch 路径已同事务种入并标记
    expect(
      a.db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(M2),
    ).toEqual({ c: 3 });
    expect(
      a.db.prepare('SELECT COUNT(*) AS c FROM habits WHERE month = ?').get(M2),
    ).toEqual({ c: 1 });
    expect(seeded(a.db, M2)).toBe(true);
    const r = await a.inject({
      method: 'GET',
      url: `/api/months/${M2}`,
      headers: { cookie },
    });
    const view = r.json() as {
      rate: number;
      todos: unknown[];
      habits: { idx: number }[];
    };
    expect(view.rate).toBe(3);
    expect(view.todos.length).toBe(3);
    expect(view.habits.map((h) => h.idx)).toEqual([0]);
    await a.app.close();
  });

  it('months 行存在且 seeded=0（旧数据形状）：GET 补种只补缺口，原 todo 行 id/position/文本/勾选不动', () => {
    const t = makeCtx();
    t.db
      .prepare(
        "INSERT INTO months(month, rate, income, expense, balance, saving, updated_at) VALUES (?, 2, '100', '', '', '', 1)",
      )
      .run(M);
    const keep = '3f2504e0-4f89-41d3-9a0c-42495f2b8a77';
    t.db
      .prepare(
        'INSERT INTO todos(id, month, text, done, position, updated_at) VALUES (?, ?, ?, 1, 5, 1)',
      )
      .run(keep, M, '旧任务');
    seedMonthOnRead(t.db, M, T0);
    const rows = t.db
      .prepare(
        'SELECT id, text, done, position FROM todos WHERE month = ? ORDER BY position',
      )
      .all(M) as { id: string; text: string; done: number; position: number }[];
    expect(rows.length).toBe(3);
    expect(rows[0]).toEqual({ id: keep, text: '旧任务', done: 1, position: 5 }); // 原行零改动
    expect(seeded(t.db, M)).toBe(true);
    // habits 无任何真实行 → 补 idx0
    expect(getMonthView(t.db, M).habits.map((h) => h.idx)).toEqual([0]);
  });

  it('已有 habits（仅 idx2）的未标记月：补 todos 不塞默认卡', () => {
    const t = makeCtx();
    t.db
      .prepare(
        "INSERT INTO months(month, rate, income, expense, balance, saving, updated_at) VALUES (?, 0, '', '', '', '', 1)",
      )
      .run(M);
    t.db
      .prepare(
        "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES (?, 2, '旧习惯', '[1]', 1)",
      )
      .run(M);
    seedMonthOnRead(t.db, M, T0);
    expect(getMonthView(t.db, M).habits.map((h) => h.idx)).toEqual([2]);
    expect(getMonthView(t.db, M).todos.length).toBe(3);
    expect(seeded(t.db, M)).toBe(true);
  });

  it('标记后全删不重种：todo.delete 全删 → GET 视图 0 条（标记持久，months 行存在与否无关）', () => {
    const t = makeCtx();
    seedMonthOnRead(t.db, M, T0);
    for (const r of t.db.prepare('SELECT id FROM todos WHERE month = ?').all(M) as {
      id: string;
    }[])
      applyOps(t.ctx, [{ op: 'todo.delete', id: r.id }], meta());
    seedMonthOnRead(t.db, M, T0 + 60_000);
    expect(getMonthView(t.db, M).todos.length).toBe(0);
  });

  it('undo month.patch（新建月）：种子行回收、标记不丢（seeded_months 不进快照）→ GET 不重种', () => {
    const t = makeCtx();
    const r = applyOps(t.ctx, [{ op: 'month.patch', month: M, rate: 4 }], meta());
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(M),
    ).toEqual({ c: 3 });
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(t.db.prepare('SELECT 1 FROM months WHERE month = ?').get(M)).toBeUndefined();
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(M),
    ).toEqual({ c: 0 });
    expect(seeded(t.db, M)).toBe(true); // 标记持久：撤销不回收
    seedMonthOnRead(t.db, M, T0 + 1000); // 已标记 → 不再补种
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(M),
    ).toEqual({ c: 0 });
  });

  it('GET seed 零 changes 零 SSE（month.patch 种入走 applyOps 记 change，边界一致）', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    await a.inject({ method: 'GET', url: `/api/months/${M2}`, headers: { cookie } });
    expect(a.db.prepare('SELECT COUNT(*) AS c FROM changes').get()).toEqual({ c: 0 });
    expect(a.t.published.length).toBe(0);
    await a.app.close();
  });
});

describe('迁移 012：seeded_months + 历史缺口月补齐', () => {
  function dbUpTo11(): DatabaseSync {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-mig-012-'));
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
      '009_seed_todos.sql',
      '010_habit_slots.sql',
      '011_seed_habit_default.sql',
    ])
      db.exec(readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
    db.prepare("UPDATE meta SET value='11' WHERE key='schema_version'").run();
    return db;
  }
  const count = (db: DatabaseSync, sql: string, p: string) =>
    (db.prepare(sql).get(p) as { c: number }).c;

  it('0/1/2-todo 月补到 3（原行不动）；零 habits 月补 idx0；仅 idx1 月不塞默认；全月写标记；幂等', () => {
    const db = dbUpTo11();
    db.prepare(
      `INSERT INTO months(month, rate, income, expense, balance, saving, updated_at)
       VALUES ('2026-09', 0, '', '', '', '', 1), ('2026-10', 0, '', '', '', '', 1),
              ('2026-11', 0, '', '', '', '', 1), ('2026-12', 3, '', '', '', '', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO todos(id, month, text, done, position, updated_at) VALUES
       ('3f2504e0-4f89-41d3-9a0c-42495f2b8a77','2026-10','旧1',1,9,1),
       ('11111111-1111-4111-8111-111111111111','2026-11','旧2',0,4,1),
       ('22222222-2222-4222-8222-222222222222','2026-11','旧3',0,6,1),
       ('33333333-3333-4333-8333-333333333333','2026-12','满',0,1,1),
       ('44444444-4444-4444-8444-444444444444','2026-12','满',0,2,1),
       ('55555555-5555-4555-8555-555555555555','2026-12','满',0,3,1)`,
    ).run();
    db.prepare(
      "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES ('2026-12', 1, '老卡', '[]', 1)",
    ).run();
    expect(runMigrations(db, MIGRATIONS_DIR)).toEqual({ from: 11, to: 12 });
    expect(count(db, 'SELECT COUNT(*) AS c FROM todos WHERE month = ?', '2026-09')).toBe(
      3,
    ); // 0→3
    expect(count(db, 'SELECT COUNT(*) AS c FROM todos WHERE month = ?', '2026-10')).toBe(
      3,
    ); // 1→3
    expect(count(db, 'SELECT COUNT(*) AS c FROM todos WHERE month = ?', '2026-11')).toBe(
      3,
    ); // 2→3
    expect(count(db, 'SELECT COUNT(*) AS c FROM todos WHERE month = ?', '2026-12')).toBe(
      3,
    ); // 满不动
    // 原行零改动（id/position/text/done 保留，补位接 max+1）
    expect(
      db
        .prepare('SELECT position FROM todos WHERE month = ? AND text = ?')
        .get('2026-10', '旧1'),
    ).toEqual({ position: 9 });
    expect(
      (
        db
          .prepare('SELECT position FROM todos WHERE month = ? ORDER BY position')
          .all('2026-10') as {
          position: number;
        }[]
      ).map((r) => r.position),
    ).toEqual([9, 10, 11]);
    // habits：09/10/11 零行 → 补 idx0；12 有 idx1 → 不塞默认
    expect(count(db, 'SELECT COUNT(*) AS c FROM habits WHERE month = ?', '2026-09')).toBe(
      1,
    );
    expect(count(db, 'SELECT COUNT(*) AS c FROM habits WHERE month = ?', '2026-12')).toBe(
      1,
    );
    expect(db.prepare("SELECT idx FROM habits WHERE month = '2026-12'").get()).toEqual({
      idx: 1,
    });
    // 标记：全部既有月份
    expect(
      count(db, 'SELECT COUNT(*) AS c FROM seeded_months WHERE month = ?', '2026-09'),
    ).toBe(1);
    expect(
      (db.prepare('SELECT COUNT(*) AS c FROM seeded_months').get() as { c: number }).c,
    ).toBe(4);
    const before = dumpAll(db);
    expect(runMigrations(db, MIGRATIONS_DIR)).toEqual({ from: 12, to: 12 });
    expect(dumpAll(db)).toEqual(before);
    db.close();
  });

  it('012 SQL 直接重放幂等（todos 补齐条件全假 / habits OR IGNORE / 标记 OR IGNORE）', () => {
    const db = dbUpTo11();
    db.prepare(
      "INSERT INTO months(month, rate, income, expense, balance, saving, updated_at) VALUES ('2026-08', 0, '', '', '', '', 1)",
    ).run();
    const sql = readFileSync(path.join(MIGRATIONS_DIR, '012_seeded_months.sql'), 'utf8');
    db.exec(sql);
    db.exec(`UPDATE meta SET value='12' WHERE key='schema_version'`);
    expect(count(db, 'SELECT COUNT(*) AS c FROM todos WHERE month = ?', '2026-08')).toBe(
      3,
    );
    db.exec(
      sql.replace(
        'CREATE TABLE seeded_months',
        'CREATE TABLE IF NOT EXISTS seeded_months_dup',
      ),
    );
    expect(count(db, 'SELECT COUNT(*) AS c FROM todos WHERE month = ?', '2026-08')).toBe(
      3,
    );
    expect(count(db, 'SELECT COUNT(*) AS c FROM habits WHERE month = ?', '2026-08')).toBe(
      1,
    );
    db.close();
  });
});

describe('[MonthUx-fixR9] habit.add 全组合枚举：任何路径无 500，undo 精确还原每卡原槽与原 checked', () => {
  const SLOTS = [0, 1, 2, 3];
  const subsets: number[][] = [];
  for (let mask = 0; mask < 16; mask++)
    subsets.push(SLOTS.filter((i) => mask & (1 << i)));
  const afters: (number | null | undefined)[] = [undefined, null, 0, 1, 2, 3];

  for (const sub of subsets) {
    for (const after of afters) {
      const label = `{${sub.join()}} after=${after === undefined ? '∅(append)' : after}`;
      it(label, () => {
        const t = makeCtx();
        for (const i of sub)
          t.db
            .prepare(
              'INSERT INTO habits(month, idx, name, checked, updated_at) VALUES (?, ?, ?, ?, 1)',
            )
            .run(M, i, `H${i}`, `[${i + 1}]`);
        const before = dumpAll(t.db);
        const op =
          after === undefined
            ? { op: 'habit.add' as const, month: M, name: 'N' }
            : after === null
              ? { op: 'habit.add' as const, month: M, name: 'N', after: null }
              : { op: 'habit.add' as const, month: M, name: 'N', after };
        let res: { changeId: string | null } | undefined;
        let err: unknown;
        try {
          res = applyOps(t.ctx, [op], meta());
        } catch (e) {
          err = e;
        }
        // 真满 4 张：任何 after 都 400，零写入
        if (sub.length >= HABIT_MAX_CARDS) {
          expect(err, label).toBeInstanceOf(AppError);
          expect((err as AppError).code, label).toBe('ValidationError');
          expect(dumpAll(t.db), label).toEqual(before);
          return;
        }
        // 锚点缺行：NotFound，零写入
        if (typeof after === 'number' && !sub.includes(after)) {
          expect(err, label).toBeInstanceOf(AppError);
          expect((err as AppError).code, label).toBe('NotFound');
          expect(dumpAll(t.db), label).toEqual(before);
          return;
        }
        // R9/R2 核心：其余全部组合必须成功，不得抛（尤其不得 CHECK 越界 500）
        expect(err, label).toBeUndefined();
        expect(res?.changeId, label).not.toBeNull();
        const rows = t.db
          .prepare(
            'SELECT idx, name, checked FROM habits WHERE month = ? ORDER BY idx ASC',
          )
          .all(M) as { idx: number; name: string; checked: string }[];
        expect(rows.length, label).toBe(sub.length + 1);
        for (const r of rows) {
          expect(r.idx, `落位越界 ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(0);
          expect(r.idx, `落位越界 ${JSON.stringify(r)}`).toBeLessThanOrEqual(3);
        }
        const order = rows.map((r) => r.name);
        const oldOrder = order.filter((x) => x !== 'N');
        const names = sub.map((i) => `H${i}`);
        if (after === undefined) {
          // append → 最小空闲槽；老行原位不动
          const free = SLOTS.find((i) => !sub.includes(i))!;
          expect(rows.find((r) => r.name === 'N')!.idx, label).toBe(free);
          expect(oldOrder, label).toEqual(names);
        } else {
          // 插位：老卡相对次序保持
          expect(oldOrder, label).toEqual(names);
          if (after === null) expect(order[0], label).toBe('N');
          else expect(order[order.indexOf('N') - 1], '新卡紧跟锚点').toBe(`H${after}`);
        }
        // 老卡 checked 数据原样
        for (const i of sub)
          expect(rows.find((r) => r.name === `H${i}`)!.checked, label).toBe(`[${i + 1}]`);
        // R9 核心：undo 把每卡还原回原槽（快照必须覆盖腾空的高位旧槽）
        undoChange(t.ctx, res!.changeId!, { userId: USER_ID, role: 'owner' });
        expect(dumpAll(t.db), `undo 应还原 {${sub.join()}} 原槽原数据`).toEqual(before);
      });
    }
  }

  it('R9 最小复现：仅 idx3 有卡 → habit.add after=null 压缩 → undo 还原 H3@3（checked=[4]）', () => {
    const t = makeCtx();
    t.db
      .prepare(
        "INSERT INTO habits(month, idx, name, checked, updated_at) VALUES (?, 3, 'H3', '[4]', 1)",
      )
      .run(M);
    const before = dumpAll(t.db);
    const r = applyOps(
      t.ctx,
      [{ op: 'habit.add', month: M, name: 'N', after: null }],
      meta(),
    );
    expect(
      t.db.prepare('SELECT idx, name FROM habits WHERE month = ? ORDER BY idx').all(M),
    ).toEqual([
      { idx: 0, name: 'N' },
      { idx: 1, name: 'H3' },
    ]);
    undoChange(t.ctx, r.changeId!, { userId: USER_ID, role: 'owner' });
    expect(dumpAll(t.db), '旧实现 keys=0..n 漏 idx3 → H3 丢失').toEqual(before);
  });
});

describe('[MonthUx-fixR11] month.patch 新建行种入前查 seeded 标记', () => {
  it('month.patch → undo → GET → 再 month.patch：不重种（0 todos/0 habits），标记持久', () => {
    const t = makeCtx();
    const r1 = applyOps(t.ctx, [{ op: 'month.patch', month: M, rate: 3 }], meta());
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(M),
    ).toEqual({ c: 3 });
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM habits WHERE month = ?').get(M),
    ).toEqual({ c: 1 });
    undoChange(t.ctx, r1.changeId!, { userId: USER_ID, role: 'owner' });
    // undo：months 行与种子回收，seeded_months 标记持久
    expect(t.db.prepare('SELECT 1 FROM months WHERE month = ?').get(M)).toBeUndefined();
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(M),
    ).toEqual({ c: 0 });
    expect(
      t.db.prepare('SELECT 1 FROM seeded_months WHERE month = ?').get(M),
    ).toBeTruthy();
    seedMonthOnRead(t.db, M, T0 + 1000); // GET：已标记 → 不补种
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(M),
    ).toEqual({ c: 0 });
    // 再 month.patch：行缺失但已标记 → 只建业务行，零种子
    const r2 = applyOps(t.ctx, [{ op: 'month.patch', month: M, rate: 2 }], meta());
    expect(r2.changeId).not.toBeNull();
    expect(t.db.prepare('SELECT rate FROM months WHERE month = ?').get(M)).toEqual({
      rate: 2,
    });
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(M),
    ).toEqual({ c: 0 });
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM habits WHERE month = ?').get(M),
    ).toEqual({ c: 0 });
    // r2 可撤销且只回收业务行
    const b2 = dumpAll(t.db);
    undoChange(t.ctx, r2.changeId!, { userId: USER_ID, role: 'owner' });
    expect(t.db.prepare('SELECT 1 FROM months WHERE month = ?').get(M)).toBeUndefined();
    expect(
      t.db.prepare('SELECT COUNT(*) AS c FROM todos WHERE month = ?').get(M),
    ).toEqual({ c: 0 });
    expect(
      t.db.prepare('SELECT 1 FROM seeded_months WHERE month = ?').get(M),
    ).toBeTruthy();
    void b2;
  });

  it('HTTP 闭环：先 month.patch 后 undo 再 month.patch，GET 恒 0 todo（无重复种入）', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const post = async (ops: unknown[]) =>
      a.inject({
        method: 'POST',
        url: '/api/ops',
        headers: { cookie, ...CSRF },
        payload: { ops },
      });
    const M2 = '2026-12';
    const r1 = await post([{ op: 'month.patch', month: M2, rate: 3 }]);
    expect(r1.statusCode).toBe(200);
    const undo = await a.inject({
      method: 'POST',
      url: `/api/changes/${(r1.json() as { changeId: string }).changeId}/undo`,
      headers: { cookie, ...CSRF },
    });
    expect(undo.statusCode).toBe(200);
    await a.inject({ method: 'GET', url: `/api/months/${M2}`, headers: { cookie } });
    const r2 = await post([{ op: 'month.patch', month: M2, rate: 1 }]);
    expect(r2.statusCode).toBe(200);
    const v = (await (
      await a.inject({ method: 'GET', url: `/api/months/${M2}`, headers: { cookie } })
    ).json()) as { rate: number; todos: unknown[]; habits: unknown[] };
    expect(v.rate).toBe(1);
    expect(v.todos.length).toBe(0); // 已标记月：零补种
    expect(v.habits.length).toBe(0);
    await a.app.close();
  });
});
