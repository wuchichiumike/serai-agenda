/**
 * Phase 2 验收测试：读取路由 + 变更/撤销路由 + 安全响应头 + SSE 鉴权。
 */

import { describe, expect, it } from 'vitest';
import { CSRF, OWNER, SLOT_OP, makeApp } from './util.js';

async function withCookie() {
  const a = await makeApp();
  const { cookie } = await a.loginCookie();
  return { a, cookie };
}

describe('读取路由（docs/04 §3）', () => {
  it('GET /api/days/:date → DayView；非法日期 400', async () => {
    const { a, cookie } = await withCookie();
    await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [SLOT_OP] },
    });
    const r = await a.inject({ method: 'GET', url: '/api/days/2026-11-09', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    const view = r.json() as { date: string; slots: Record<string, string> };
    expect(view.date).toBe('2026-11-09');
    expect(view.slots['9']).toBe('开会');
    const bad = await a.inject({ method: 'GET', url: '/api/days/2026-02-30', headers: { cookie } });
    expect(bad.statusCode).toBe(400);
    await a.app.close();
  });

  it('GET /api/days?from=&to=：区间 ≤62 天；63 天 400', async () => {
    const { a, cookie } = await withCookie();
    const ok = await a.inject({
      method: 'GET',
      url: '/api/days?from=2026-11-01&to=2027-01-01',
      headers: { cookie },
    });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as unknown[]).length).toBe(62);
    const over = await a.inject({
      method: 'GET',
      url: '/api/days?from=2026-11-01&to=2027-01-02',
      headers: { cookie },
    });
    expect(over.statusCode).toBe(400);
    await a.app.close();
  });

  it('GET /api/months/:month → MonthView；非法 400', async () => {
    const { a, cookie } = await withCookie();
    const r = await a.inject({ method: 'GET', url: '/api/months/2026-11', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    const view = r.json() as {
      month: string;
      days: unknown[];
      habits: unknown[];
      todos: unknown[];
    };
    expect(view.month).toBe('2026-11');
    expect(view.days.length).toBe(42);
    // [MonthUx-fixR1] GET 物化 1 张 idx0 真实默认卡（读取层零合成；不再是固定两张）
    expect(view.habits.length).toBe(1);
    // [MonthUx 需求①] GET 时物化 3 条真实 TO DO 空行
    expect(view.todos.length).toBe(3);
    const bad = await a.inject({ method: 'GET', url: '/api/months/2026-13', headers: { cookie } });
    expect(bad.statusCode).toBe(400);
    await a.app.close();
  });

  it('GET /api/years/:year → YearView；超范围 400', async () => {
    const { a, cookie } = await withCookie();
    const r = await a.inject({ method: 'GET', url: '/api/years/2026', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    const bad = await a.inject({ method: 'GET', url: '/api/years/1900', headers: { cookie } });
    expect(bad.statusCode).toBe(400);
    await a.app.close();
  });

  it('projects / calendar / search', async () => {
    const { a, cookie } = await withCookie();
    const pid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const created = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: {
        ops: [
          { op: 'project.create', id: pid, title: '写论文', date: '2026-11-09' },
          { op: 'project.item', projectId: pid, grp: 0, idx: 0, text: '引言' },
          { op: 'slot.set', date: '2026-11-09', hour: 9, text: '写论文提纲' },
        ],
      },
    });
    expect(created.statusCode).toBe(200);
    const projects = await a.inject({ method: 'GET', url: '/api/projects', headers: { cookie } });
    expect(projects.statusCode).toBe(200);
    const list = projects.json() as { id: string; title: string; doneCount: number }[];
    expect(list[0]?.title).toBe('写论文');
    const one = await a.inject({
      method: 'GET',
      url: `/api/projects/${list[0]?.id}`,
      headers: { cookie },
    });
    expect(one.statusCode).toBe(200);
    const missing = await a.inject({
      method: 'GET',
      url: '/api/projects/00000000-0000-4000-8000-000000000000',
      headers: { cookie },
    });
    expect(missing.statusCode).toBe(404);

    const marks = await a.inject({
      method: 'GET',
      url: '/api/calendar/marks?from=2026-01-01&to=2026-12-31',
      headers: { cookie },
    });
    expect((marks.json() as { dates: string[] }).dates).toContain('2026-11-09');
    const s = await a.inject({
      method: 'GET',
      url: '/api/search?q=%E5%86%99%E8%AE%BA%E6%96%87',
      headers: { cookie },
    });
    const hits = (s.json() as { hits: { kind: string; text: string }[] }).hits;
    expect(hits.some((h) => h.kind === 'project' && h.text === '写论文')).toBe(true);
    await a.app.close();
  });
});

describe('变更与撤销路由', () => {
  it('GET /api/changes 列表 + GET /api/changes/:id 详情 + undo 链路', async () => {
    const { a, cookie } = await withCookie();
    const w = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [SLOT_OP] },
    });
    const changeId = (w.json() as { changeId: string }).changeId;
    const list = await a.inject({
      method: 'GET',
      url: '/api/changes?limit=5',
      headers: { cookie },
    });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: { id: string; undoable: boolean; username: string; source: string }[] }).items;
    expect(items[0]?.id).toBe(changeId);
    expect(items[0]?.undoable).toBe(true);
    expect(items[0]?.username).toBe('testuser');
    expect(items[0]?.source).toBe('web');

    const detail = await a.inject({
      method: 'GET',
      url: `/api/changes/${changeId}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    const d = detail.json() as { ops: { op: string }[]; preview: unknown[] };
    expect(d.ops[0]?.op).toBe('slot.set');
    expect(d.preview.length).toBe(1);

    const undo = await a.inject({
      method: 'POST',
      url: `/api/changes/${changeId}/undo`,
      headers: { cookie, ...CSRF },
      payload: {},
    });
    expect(undo.statusCode).toBe(200);
    const day = await a.inject({ method: 'GET', url: '/api/days/2026-11-09', headers: { cookie } });
    expect((day.json() as { slots: Record<string, string> }).slots['9']).toBeUndefined();

    const again = await a.inject({
      method: 'POST',
      url: `/api/changes/${changeId}/undo`,
      headers: { cookie, ...CSRF },
      payload: {},
    });
    expect(again.statusCode).toBe(409);
    const missing = await a.inject({
      method: 'GET',
      url: '/api/changes/00000000-0000-4000-8000-000000000000',
      headers: { cookie },
    });
    expect(missing.statusCode).toBe(404);
    await a.app.close();
  });

  it('非法 Op → 400 ValidationError，details.issues 存在', async () => {
    const { a, cookie } = await withCookie();
    const r = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [{ op: 'slot.set', date: '2026-02-30', hour: 9, text: 'x' }] },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { error: { code: string; details: { issues: unknown[] } } };
    expect(body.error.code).toBe('ValidationError');
    expect(body.error.details.issues.length).toBeGreaterThan(0);
    await a.app.close();
  });
});

describe('安全响应头（docs/01 §5）', () => {
  it('CSP / nosniff / Referrer-Policy；/api/* no-store；公网 Host 加 HSTS', async () => {
    const a = await makeApp();
    const r = await a.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: 'agenda.serainetwork.com' },
    });
    expect(r.headers['content-security-policy']).toContain("default-src 'self'");
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['referrer-policy']).toBe('same-origin');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['strict-transport-security']).toBe('max-age=15552000');
    const local = await a.inject({ method: 'GET', url: '/api/health' });
    expect(local.headers['strict-transport-security']).toBeUndefined();
    await a.app.close();
  });
});

describe('SSE 鉴权', () => {
  it('GET /api/events 未登录 → 401（不 hijack）', async () => {
    const a = await makeApp();
    const r = await a.inject({ method: 'GET', url: '/api/events' });
    expect(r.statusCode).toBe(401);
    await a.app.close();
  });
});

describe('日志不含凭据（docs/10 §2.9）', () => {
  it('完整流程的日志快照里没有 password / sat_ / sa_session=', async () => {
    const a = await makeApp({ agent: true, logLevel: 'info' });
    const { cookie } = await a.loginCookie();
    const { token } = await a.loginToken(OWNER.username, OWNER.password, 'dsh');
    await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [SLOT_OP] },
    });
    await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { authorization: `Bearer ${token}` },
      payload: { ops: [{ ...SLOT_OP, hour: 10 }] },
    });
    const lines = a.logs
      .map((l) => l.msg + JSON.stringify(l.fields ?? {}))
      .join('\n')
      .toLowerCase();
    expect(lines).not.toContain('password');
    expect(lines).not.toContain('sat_');
    expect(lines).not.toContain('sa_session=');
    expect(lines).not.toContain('testpassword');
    await a.app.close();
  });
});

describe('[Project-real-rows] 环形进度只统计已写入条目', () => {
  it('空条目勾选完成不进入 doneCount；写入后再勾选才计 1', async () => {
    const { a, cookie } = await withCookie();
    const pid = '4f9a2c74-8f0e-4b7c-9f2a-1d6b5e7c8a90';
    await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [{ op: 'project.create', id: pid, title: '环形进度' }] },
    });
    const brief = async () => {
      const r = await a.inject({ method: 'GET', url: '/api/projects', headers: { cookie } });
      const list = r.json() as { id: string; doneCount: number; filledCount: number }[];
      return list.find((x) => x.id === pid)!;
    };
    // 空行勾选：done=1 但文本为空 → 两个计数都不涨
    await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [{ op: 'project.item', projectId: pid, grp: 0, idx: 0, done: true }] },
    });
    expect(await brief()).toMatchObject({ doneCount: 0, filledCount: 0 });
    // 写入文本并勾选 → 1/1
    await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: { cookie, ...CSRF },
      payload: { ops: [{ op: 'project.item', projectId: pid, grp: 0, idx: 0, text: '做完这件事' }] },
    });
    expect(await brief()).toMatchObject({ doneCount: 1, filledCount: 1 });
    await a.app.close();
  });
});
