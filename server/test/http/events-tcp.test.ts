/**
 * Phase 4 验收补刀（captain 要点 4）：/api/events 真 TCP 生命周期回归。
 * openSse 修复（ae0ab7e）前挂 req.raw 'close'，真实服务器上来流的订阅会被
 * 立即清理（请求体读完即 close），inject 掩盖该语义——这里必须真 listen。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EventEmitter } from 'node:events';
import type { FastifyInstance } from 'fastify';
import { makeCtx, testConfig, T0, USER_ID, type TestCtx } from '../util.js';
import { cookieFor } from './util.js';
import { buildApp } from '../../src/http/app.js';
import { syncUsersFromConfig } from '../../src/auth/users.js';

const PORT = 18931;
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = BASE;

let t: TestCtx;
let app: FastifyInstance;
let cookie: string;

beforeAll(async () => {
  t = makeCtx(T0);
  const config = testConfig();
  config.port = PORT;
  t.ctx.config = config;
  await syncUsersFromConfig(t.db, config, t.clock);
  app = await buildApp(t.ctx);
  await app.listen({ host: '127.0.0.1', port: PORT });
  cookie = cookieFor(t, USER_ID);
});

afterAll(async () => {
  await app.close();
});

function busListeners(): number {
  const ee = (t.ctx.bus as unknown as { ee: EventEmitter }).ee;
  return ee.listenerCount('change');
}

async function postOps(ops: unknown[]): Promise<string> {
  const r = await fetch(`${BASE}/api/ops`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'x-agenda-csrf': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ ops }),
  });
  if (r.status !== 200) throw new Error(`ops ${r.status}: ${await r.text()}`);
  const body = (await r.json()) as { changeId: string };
  return body.changeId;
}

describe('/api/events 真 TCP（Phase 2 SSE + ae0ab7e 回归）', () => {
  it('长连接在请求体读完后保持存活；后续 op/undo 的 change 事件都送达；断开后订阅清理', async () => {
    const base = busListeners();
    const res = await fetch(`${BASE}/api/events`, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(busListeners()).toBe(base + 1);

    const rd = res.body!.getReader();
    const dec = new TextDecoder();
    const events: { event: string; data: Record<string, unknown> }[] = [];
    let buf = '';
    const pump = async (want: number, timeoutMs: number): Promise<void> => {
      const deadline = Date.now() + timeoutMs;
      while (events.length < want && Date.now() < deadline) {
        const p = rd.read();
        const raced = await Promise.race([
          p.then((v) => ({ v })),
          new Promise<{ v: null }>((r2) => setTimeout(() => r2({ v: null }), Math.max(50, deadline - Date.now()))),
        ]);
        if (raced.v === null) {
          p.then((v) => {
            if (v.value) buf += dec.decode(v.value, { stream: true });
          }).catch(() => undefined);
          break;
        }
        const { done, value } = raced.v;
        if (done) break;
        buf += dec.decode(value, { stream: true });
        for (;;) {
          const i = buf.indexOf('\n\n');
          if (i < 0) break;
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(block);
          const dt = /^data: (.+)$/m.exec(block);
          if (ev && dt)
            events.push({ event: ev[1]!, data: JSON.parse(dt[1]!) as Record<string, unknown> });
        }
      }
    };

    // 首块（open 注释/流建立）后连接必须持续可读：先做一次 op
    const cid = await postOps([{ op: 'slot.set', date: '2026-11-09', hour: 9, text: 'SSE 真连' }]);
    await pump(1, 3000);
    const e1 = events.find((e) => e.event === 'change');
    expect(e1, '未收到 change 事件（SSE 流被过早关闭？）').toBeTruthy();
    expect(e1!.data['changeId']).toBe(cid);
    expect(e1!.data['source']).toBe('web');
    expect(e1!.data['scopes']).toContain('day:2026-11-09');

    // 流在第一次事件之后仍然活着：undo 再触发一个事件
    const u = await fetch(`${BASE}/api/changes/${cid}/undo`, {
      method: 'POST',
      headers: { cookie, origin: ORIGIN, 'x-agenda-csrf': '1', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(u.status).toBe(200);
    const undoBody = (await u.json()) as { changeId: string };
    await pump(2, 3000);
    const e2 = events.filter((e) => e.event === 'change')[1];
    expect(e2, 'undo 的 change 事件未送达（长连接中途死亡）').toBeTruthy();
    expect(e2!.data['changeId']).toBe(undoBody.changeId);
    expect(e2!.data['source']).toBe('undo');

    // 客户端断开 → 订阅清理
    await rd.cancel();
    await new Promise((r) => setTimeout(r, 300));
    expect(busListeners()).toBe(base);
  });

  it('未鉴权真 TCP 请求 401（不 hijack）', async () => {
    const r = await fetch(`${BASE}/api/events`);
    expect(r.status).toBe(401);
  });
});
