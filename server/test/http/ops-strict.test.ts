/**
 * [DefectFix-DG1] D1/D4：/api/ops 协议 strict 化。
 * 复现事件形态：movie.patch 带拼错键 release + 合法字段 →
 * 旧行为 200 静默丢弃（局部成功谎报），目标 400 且 details.issues 指出未知键、零写入。
 * 同时覆盖 preview/dryRun 路径（routes/ops.ts dryRun → previewOps → parseOps）。
 */

import { describe, expect, it } from 'vitest';
import { CSRF, makeApp } from './util.js';

type OpsResponse = {
  error?: { code: string; message: string; details?: { issues?: { path: (string | number)[]; message: string; code: string }[] } };
  changeId?: string | null;
  created?: Record<string, string>;
};

const writeHeaders = (cookie: string) => ({ cookie, ...CSRF });

describe('/api/ops strict — 未知键 400（终结静默丢弃谎报成功）', () => {
  it('movie.patch 混合合法+未知键 release → 400 issues 指出未知键，零写入', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const seed = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: writeHeaders(cookie),
      payload: { ops: [{ op: 'movie.add', year: 2026, title: '天才游戏' }] },
    });
    expect(seed.statusCode).toBe(200);
    const id = Object.values((seed.json() as OpsResponse).created!)[0]!;
    const changesBefore = (a.db.prepare('SELECT COUNT(*) AS n FROM changes').get() as { n: number }).n;

    const r = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: writeHeaders(cookie),
      payload: { ops: [{ op: 'movie.patch', id, title: '天才游戏', rate: 3, release: '2026' }] },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as OpsResponse;
    expect(body.error?.code).toBe('ValidationError');
    const issues = body.error?.details?.issues ?? [];
    expect(issues.some((i) => i.code === 'unrecognized_keys' && i.message.includes('release'))).toBe(true);

    // 零写入：无新 change，合法字段 title/rate 也没落库（无半成功）
    const changesAfter = (a.db.prepare('SELECT COUNT(*) AS n FROM changes').get() as { n: number }).n;
    expect(changesAfter).toBe(changesBefore);
    const view = await a.inject({ method: 'GET', url: '/api/years/2026', headers: { cookie } });
    const movie = (view.json() as { movies: { id: string; rate: number }[] }).movies.find((m) => m.id === id)!;
    expect(movie.rate).toBe(0);
    await a.app.close();
  });

  it('dryRun 预览路径同样 400（previewOps → parseOps 与正式写入一致）', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const r = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: writeHeaders(cookie),
      payload: {
        dryRun: true,
        ops: [{ op: 'reading.patch', id: '3f2504e0-4f89-41d3-9a0c-42495f2b8a77', notes: 'x' }],
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as OpsResponse;
    expect(body.error?.code).toBe('ValidationError');
    expect(
      (body.error?.details?.issues ?? []).some((i) => i.code === 'unrecognized_keys' && i.message.includes('notes')),
    ).toBe(true);
    await a.app.close();
  });

  it('对照：全已知键的合法 patch 仍 200（strict 不误伤 web/插件正常发送面）', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const seed = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: writeHeaders(cookie),
      payload: { ops: [{ op: 'movie.add', year: 2026, title: '沙丘2', released: '2024' }] },
    });
    expect(seed.statusCode).toBe(200);
    const id = Object.values((seed.json() as OpsResponse).created!)[0]!;
    const r = await a.inject({
      method: 'POST',
      url: '/api/ops',
      headers: writeHeaders(cookie),
      payload: { ops: [{ op: 'movie.patch', id, released: '2024 年引进', rate: 4 }] },
    });
    expect(r.statusCode).toBe(200);
    await a.app.close();
  });
});
