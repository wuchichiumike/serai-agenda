/**
 * [DefectFix-DG4] GET /api/ops/schema：运行时能力端点。
 * 200 + 形状 + 指纹稳定；owner cookie 与 agent/dsh bearer 均可读；未登录 401。
 */

import { describe, expect, it } from 'vitest';
import { opsSchemaSnapshot, opsSchemaVersion, type OpsSchemaResponse } from '@serai-agenda/shared';
import { AGENT, HOST, bearerFor, makeApp, userId } from './util.js';

function body(r: { json(): unknown }): OpsSchemaResponse {
  return r.json() as OpsSchemaResponse;
}

describe('GET /api/ops/schema', () => {
  it('owner cookie：200，形状与 shared 快照一致', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const r = await a.inject({ method: 'GET', url: '/api/ops/schema', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    const b = body(r);
    expect(b.version).toMatch(/^[0-9a-f]{16}$/);
    expect(b.version).toBe(opsSchemaVersion());
    expect(b.opCount).toBe(32);
    expect(b.schema).toMatchObject({ type: 'array', minItems: 1, maxItems: 200 });
    expect((b.schema.items as { oneOf: Record<string, unknown>[] }).oneOf).toHaveLength(32);
    expect(b.quickref).toContain('- movie.patch:');
    expect(b.quickref).toContain('released?');
    expect(b.quickref).toBe(opsSchemaSnapshot().quickref);
    await a.app.close();
  });

  it('指纹稳定：同一进程两次请求返回逐字节相同的快照', async () => {
    const a = await makeApp();
    const { cookie } = await a.loginCookie();
    const r1 = await a.inject({ method: 'GET', url: '/api/ops/schema', headers: { cookie } });
    const r2 = await a.inject({ method: 'GET', url: '/api/ops/schema', headers: { cookie } });
    expect(r2.rawPayload.toString()).toBe(r1.rawPayload.toString());
    await a.app.close();
  });

  it('agent 与 dsh bearer 均可读', async () => {
    const a = await makeApp({ agent: true });
    const { token: agentToken, status } = await a.loginToken(AGENT.username, AGENT.password, 'web-agent');
    expect(status).toBe(200);
    const r1 = await a.inject({
      method: 'GET',
      url: '/api/ops/schema',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(r1.statusCode).toBe(200);
    expect(body(r1).version).toBe(opsSchemaVersion());

    const dshToken = bearerFor(a.t, userId(a.t, 'testuser'), 'dsh');
    const r2 = await a.inject({
      method: 'GET',
      url: '/api/ops/schema',
      headers: { authorization: `Bearer ${dshToken}` },
    });
    expect(r2.statusCode).toBe(200);
    expect(body(r2).opCount).toBe(32);
    await a.app.close();
  });

  it('未登录 401；GET 不需要 CSRF 头', async () => {
    const a = await makeApp();
    const r = await a.inject({ method: 'GET', url: '/api/ops/schema', headers: { host: HOST } });
    expect(r.statusCode).toBe(401);
    await a.app.close();
  });
});
