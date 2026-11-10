/**
 * Phase 2 验收补刀（docs/10 §2，captain 指定清单）：
 * - token client 字段 >32 字符拒绝
 * - /api/export 附件文件名格式 serai-agenda-YYYYMMDD.json
 * - agent bearer 访问 /api/agent/*：Phase 2 路由未注册（Phase 4 交付），断言绝不 2xx
 * - Bearer 与 cookie 并存时 bearer 优先；bearer 无效回落 cookie
 * - 公网 Origin 在允许列表时 CSRF 两条件放行
 * - bearer 过期（TTL 推进）→ 401
 * - 429 的 retryAfterSec 从最后一次失败起算，随时间递减
 */

import { describe, expect, it } from 'vitest';
import type { ExportPayload } from '@serai-agenda/shared';
import {
  AGENT,
  CSRF,
  HOST,
  OWNER,
  SLOT_OP,
  makeApp,
  userId,
} from './util.js';

describe('token 与 source 细节（docs/04 §2/§3）', () => {
  it('client 超过 32 字符 → 400 ValidationError', async () => {
    const a = await makeApp();
    const r = await a.app.inject({
      method: 'POST',
      url: '/api/auth/token',
      headers: { host: HOST },
      payload: { username: OWNER.username, password: OWNER.password, client: 'x'.repeat(33) },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { error: { code: string } }).error.code).toBe('ValidationError');
    // 32 字符恰好通过
    const ok = await a.app.inject({
      method: 'POST',
      url: '/api/auth/token',
      headers: { host: HOST },
      payload: { username: OWNER.username, password: OWNER.password, client: 'x'.repeat(32) },
    });
    expect(ok.statusCode).toBe(200);
    await a.app.close();
  });

  it('Bearer 与 cookie 并存：bearer 优先（身份=agent，source 按 bearer client）', async () => {
    const a = await makeApp({ agent: true });
    const { token: agentTok } = await a.loginToken(AGENT.username, AGENT.password, 'dsh');
    const { cookie } = await a.loginCookie(); // owner 的 cookie 会话
    const r = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${agentTok}`, cookie, origin: CSRF.origin, 'x-agenda-csrf': '1' },
      payload: { ops: [{ ...SLOT_OP, hour: 9 }] },
    });
    expect(r.statusCode).toBe(200);
    const row = a.db
      .prepare('SELECT source, user_id FROM changes ORDER BY rowid DESC LIMIT 1')
      .get() as { source: string; user_id: string };
    expect(row.source).toBe('dsh');
    expect(row.user_id).toBe(userId(a.t, AGENT.username));
    await a.app.close();
  });

  it('bearer 无效回落 cookie；两者皆无效 → 401', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const fallback = await a.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: 'Bearer sat_not-a-real-token', cookie },
    });
    expect(fallback.statusCode).toBe(200);
    expect((fallback.json() as { session: { kind: string } }).session.kind).toBe('cookie');
    const none = await a.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: 'Bearer sat_not-a-real-token' },
    });
    expect(none.statusCode).toBe(401);
    await a.app.close();
  });

  it('bearer 超过 TTL 后 → 401；cookie 滑动续期在 TTL 内仍有效', async () => {
    const a = await makeApp();
    const { token } = await a.loginToken(OWNER.username, OWNER.password, 'dsh');
    const { cookie } = await a.loginCookie();
    a.t.clock.advance(a.config.tokenTtlMs + 1000); // 24h+1s
    const dead = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${token}` },
      payload: { ops: [{ ...SLOT_OP, hour: 9 }] },
    });
    expect(dead.statusCode).toBe(401);
    // cookie 会话 TTL 30 天仍有效
    const alive = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, origin: CSRF.origin, 'x-agenda-csrf': '1' },
      payload: { ops: [{ ...SLOT_OP, hour: 10 }] },
    });
    expect(alive.statusCode).toBe(200);
    await a.app.close();
  });
});

describe('export 文件名与 CSRF 允许列表', () => {
  it('/api/export 附件文件名 = serai-agenda-YYYYMMDD.json', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const r = await a.inject({ method: 'GET', url: '/api/export', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    expect(String(r.headers['content-disposition'])).toMatch(
      /^attachment; filename="serai-agenda-\d{8}\.json"$/,
    );
    await a.app.close();
  });

  it('[G4/P1-1] 导出含 project_groups：组标题与空组不丢失', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const projectId = '3f2a1b6c-7d5e-4a9c-8b3f-1e2d4c6a8b0f';
    const opsRes = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, origin: CSRF.origin, 'x-agenda-csrf': '1' },
      payload: {
        ops: [
          { op: 'project.create', id: projectId, title: '导出组测试' },
          { op: 'project.group', projectId, grp: 1, title: '文献阅读' },
          { op: 'project.group.add', projectId },
        ],
      },
    });
    expect(opsRes.statusCode, opsRes.body).toBe(200);

    const r = await a.inject({ method: 'GET', url: '/api/export', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    const payload = r.json() as ExportPayload;
    expect(payload.tables).toHaveProperty('project_groups');

    type GroupRow = { project_id: string; grp: number; title: string };
    const groups = (payload.tables['project_groups'] as GroupRow[])
      .filter((g) => g.project_id === projectId)
      .sort((x, y) => x.grp - y.grp);
    // project.create 预插组 0/1/2（Project-v4），group.add 追加空组 3
    expect(groups.map((g) => g.grp)).toEqual([0, 1, 2, 3]);
    expect(groups.find((g) => g.grp === 1)?.title).toBe('文献阅读');

    type ItemRow = { project_id: string; grp: number };
    const itemGrps = new Set(
      (payload.tables['project_items'] as ItemRow[])
        .filter((i) => i.project_id === projectId)
        .map((i) => i.grp),
    );
    // 空组（无任何条目行）也必须在导出中——组模型数据完整性
    expect(itemGrps.has(3)).toBe(false);
    expect(groups.some((g) => g.grp === 3)).toBe(true);
    await a.app.close();
  });

  it('公网 Origin（允许列表内）+ CSRF 头 → 200；无 CSRF 头 → 403', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const ok = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: {
        cookie,
        origin: 'https://agenda.serainetwork.com',
        'x-agenda-csrf': '1',
      },
      payload: { ops: [SLOT_OP] },
    });
    expect(ok.statusCode).toBe(200);
    const noHeader = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, origin: 'https://agenda.serainetwork.com' },
      payload: { ops: [{ ...SLOT_OP, hour: 10 }] },
    });
    expect(noHeader.statusCode).toBe(403);
    await a.app.close();
  });
});

describe('agent 边界与限流细节', () => {
  it('agent bearer 访问 /api/agent/*：Phase 2 未注册（Phase 4 交付），绝不 2xx', async () => {
    const a = await makeApp({ agent: true });
    const { token: agentTok } = await a.loginToken(AGENT.username, AGENT.password);
    // Phase 2：路由不存在 → 404；Phase 4 实现后此断言应升级为 403（agent 不可访问网页端专属？
    // docs/04：/api/agent/* 归 agent 所有，届时由 Phase 4 验收覆盖）。这里只钉死「不越权 2xx 给未实现路由」。
    for (const url of ['/api/agent/analyze', '/api/agent/proposals']) {
      const r = await a.inject({ method: 'POST', url, headers: { authorization: `Bearer ${agentTok}` }, payload: {} });
      expect([401, 403, 404]).toContain(r.statusCode);
    }
    await a.app.close();
  });

  it('429 的 retryAfterSec 从最后一次失败起算，随时间递减', async () => {
    const a = await makeApp();
    for (let i = 0; i < 5; i++) {
      await a.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { host: HOST },
        payload: { username: OWNER.username, password: 'definitely-wrong-1' },
      });
    }
    const first = await a.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: HOST },
      payload: { username: OWNER.username, password: 'definitely-wrong-1' },
    });
    expect(first.statusCode).toBe(429);
    const r1 = (first.json() as { error: { details: { retryAfterSec: number } } }).error.details
      .retryAfterSec;
    expect(r1).toBeGreaterThan(14 * 60); // 刚锁：≈900
    a.t.clock.advance(10 * 60_000);
    const second = await a.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: HOST },
      payload: { username: OWNER.username, password: 'definitely-wrong-1' },
    });
    expect(second.statusCode).toBe(429);
    const r2 = (second.json() as { error: { details: { retryAfterSec: number } } }).error.details
      .retryAfterSec;
    expect(r2).toBeLessThanOrEqual(5 * 60 + 1);
    expect(r2).toBeGreaterThanOrEqual(5 * 60 - 60);
    // 到 15 分钟整点解锁
    a.t.clock.advance(15 * 60_000 - 10 * 60_000 + 1000);
    const after = await a.loginCookie();
    expect(after.status).toBe(200);
    await a.app.close();
  });

  it('用户名大小写不敏感限流（TestUser 与 testuser 同桶）', async () => {
    const a = await makeApp();
    for (let i = 0; i < 5; i++) {
      await a.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { host: HOST },
        payload: { username: i % 2 ? 'TestUser' : 'TESTUSER', password: 'definitely-wrong-1' },
      });
    }
    const r = await a.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: HOST },
      payload: { username: 'testuser', password: OWNER.password },
    });
    expect(r.statusCode).toBe(429);
    await a.app.close();
  });
});
