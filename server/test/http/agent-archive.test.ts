/**
 * 「开启新对话」归档（[Chat-new]，docs/04 §网站agent）：
 * POST /api/agent/conversations/:id/archive 204/幂等/404/agent 403；
 * GET 列表排除归档；GET 详情 archived 字段且归档 7 天内可读；
 * purgeOld 物理删归档超 7 天的会话（proposals → agent_messages → 会话，
 * 顺序由 FK 引用链决定），7 天内归档与活跃会话保留。
 */

import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { makeApp, AGENT } from '../http/util.js';
import { makeCtx, T0 } from '../util.js';
import { purgeOld } from '../../src/maintenance/purge.js';

const CSRF = { origin: 'http://127.0.0.1:8080', 'x-agenda-csrf': '1' };

async function ownerCookie(a: Awaited<ReturnType<typeof makeApp>>): Promise<string> {
  const { cookie } = await a.loginCookie();
  return cookie;
}

async function newConv(a: Awaited<ReturnType<typeof makeApp>>, cookie: string): Promise<string> {
  const r = await a.inject({
    method: 'POST',
    url: '/api/agent/conversations',
    headers: { cookie, ...CSRF },
  });
  expect(r.statusCode).toBe(201);
  return (r.json() as { id: string }).id;
}

describe('POST /api/agent/conversations/:id/archive', () => {
  it('归档 204 → 幂等再 204（时间戳不变）→ 不存在 404', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const conv = await newConv(a, cookie);

    const r1 = await a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${conv}/archive`,
      headers: { cookie, ...CSRF },
    });
    expect(r1.statusCode).toBe(204);
    const ts = (
      a.db.prepare('SELECT archived_at FROM agent_conversations WHERE id = ?').get(conv) as {
        archived_at: number;
      }
    ).archived_at;
    expect(ts).toBe(T0);

    // 幂等：再归档仍 204，时间戳保持首次
    a.t.clock.advance(3600_000);
    const r2 = await a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${conv}/archive`,
      headers: { cookie, ...CSRF },
    });
    expect(r2.statusCode).toBe(204);
    expect(
      a.db.prepare('SELECT archived_at FROM agent_conversations WHERE id = ?').get(conv),
    ).toEqual({ archived_at: ts });

    const r3 = await a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${randomUUID()}/archive`,
      headers: { cookie, ...CSRF },
    });
    expect(r3.statusCode).toBe(404);
    await a.app.close();
  });

  it('agent 角色 403；未登录 401', async () => {
    const a = await makeApp({ agent: true });
    const cookie = await ownerCookie(a);
    const conv = await newConv(a, cookie);
    const { token } = await a.loginToken(AGENT.username, AGENT.password);
    const r = await a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${conv}/archive`,
      headers: { authorization: `Bearer ${token}`, ...CSRF },
    });
    expect(r.statusCode).toBe(403);
    const r2 = await a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${conv}/archive`,
      headers: { ...CSRF },
    });
    expect(r2.statusCode).toBe(401);
    await a.app.close();
  });

  it('列表排除归档；详情带 archived 且归档 7 天内可读', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const c1 = await newConv(a, cookie);
    const c2 = await newConv(a, cookie);

    const list = () =>
      a.inject({ method: 'GET', url: '/api/agent/conversations', headers: { cookie } });
    expect(((await list()).json() as { id: string }[]).map((x) => x.id).sort()).toEqual(
      [c1, c2].sort(),
    );

    let d = await a.inject({
      method: 'GET',
      url: `/api/agent/conversations/${c1}`,
      headers: { cookie },
    });
    expect((d.json() as { archived: boolean }).archived).toBe(false);

    await a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${c1}/archive`,
      headers: { cookie, ...CSRF },
    });
    const ids = ((await list()).json() as { id: string }[]).map((x) => x.id);
    expect(ids).toEqual([c2]); // 归档不进列表

    // 归档后 6 天：详情仍可读，archived=true
    a.t.clock.advance(6 * 86400_000);
    d = await a.inject({
      method: 'GET',
      url: `/api/agent/conversations/${c1}`,
      headers: { cookie },
    });
    expect(d.statusCode).toBe(200);
    expect((d.json() as { archived: boolean }).archived).toBe(true);
    await a.app.close();
  });
});

describe('purgeOld 归档会话 7 天滚动清理（docs/05）', () => {
  function seedConv(
    db: ReturnType<typeof makeCtx>['db'],
    id: string,
    archivedAt: number | null,
    withContent: boolean,
  ): void {
    db.prepare(
      'INSERT INTO agent_conversations(id, created_at, updated_at, title, archived_at) VALUES (?, ?, ?, ?, ?)',
    ).run(id, T0 - 10 * 86400_000, T0 - 10 * 86400_000, '', archivedAt);
    if (!withContent) return;
    db.prepare(
      `INSERT INTO agent_messages(id, conversation_id, seq, role, content, meta, created_at)
       VALUES (?, ?, 1, 'user', '开会', '{}', ?)`,
    ).run(`${id}-m1`, id, T0);
    db.prepare(
      `INSERT INTO proposals(id, conversation_id, message_id, ops, preview, base_fp, status, created_at, updated_at)
       VALUES (?, ?, ?, '[]', '[]', '{}', 'pending', ?, ?)`,
    ).run(`${id}-p1`, id, `${id}-m1`, T0, T0);
  }

  it('删 8 天前归档（含 proposals/messages 级联物理删），保留 6 天前归档与活跃会话；未归档永不清理', () => {
    const t = makeCtx(T0);
    seedConv(t.db, 'c-stale', T0 - 8 * 86400_000, true);
    seedConv(t.db, 'c-fresh', T0 - 6 * 86400_000, true);
    seedConv(t.db, 'c-active', null, true);

    const counts = purgeOld(t.db, t.clock);
    expect(counts.conversations).toBe(1);
    const convs = t.db
      .prepare('SELECT id FROM agent_conversations ORDER BY id')
      .all()
      .map((r) => (r as { id: string }).id);
    expect(convs).toEqual(['c-active', 'c-fresh']);
    // 物理删干净：无孤儿 messages / proposals
    expect(
      t.db.prepare("SELECT COUNT(*) AS n FROM agent_messages WHERE conversation_id='c-stale'").get(),
    ).toEqual({ n: 0 });
    expect(
      t.db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE conversation_id='c-stale'").get(),
    ).toEqual({ n: 0 });
    // 保留会话的内容原样
    expect(
      t.db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE conversation_id='c-fresh'").get(),
    ).toEqual({ n: 1 });
    expect(
      t.db.prepare("SELECT COUNT(*) AS n FROM agent_messages WHERE conversation_id='c-active'").get(),
    ).toEqual({ n: 1 });

    // 再跑一次：6 天归档仍未到期；推进到 7 天后到期被清
    expect(purgeOld(t.db, t.clock).conversations).toBe(0);
    t.clock.advance(2 * 86400_000);
    expect(purgeOld(t.db, t.clock).conversations).toBe(1);
    expect(
      t.db.prepare("SELECT COUNT(*) AS n FROM agent_conversations WHERE id='c-fresh'").get(),
    ).toEqual({ n: 0 });
    // 活跃会话（archived_at 为空）无论多旧都不进此清理
    expect(
      t.db.prepare("SELECT COUNT(*) AS n FROM agent_conversations WHERE id='c-active'").get(),
    ).toEqual({ n: 1 });
  });
});
