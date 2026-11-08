/**
 * SSE 生命周期回归（真实 listen，非 inject）：
 * Node ≥16 的 IncomingMessage 在请求体读完即发 'close'，openSse 必须挂
 * 响应流的 close，否则超过请求体读取时长的回合（LLM 多轮）事件会被全部丢弃。
 * inject 的 MockRequest 掩盖这一语义，所以这里必须真 TCP。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeCtx, testConfig, T0, USER_ID } from '../util.js';
import type { TestCtx } from '../util.js';
import { cookieFor } from '../http/util.js';
import { buildApp } from '../../src/http/app.js';
import { syncUsersFromConfig } from '../../src/auth/users.js';
import { startMockLlm, textTurn, toolCallTurn, type MockLlm } from './mock-llm.js';

const PORT = 18923;
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = BASE;

type Harness = {
  t: TestCtx;
  app: FastifyInstance;
  cookie: string;
  conv: string;
};

async function listen(): Promise<Harness> {
  const t = makeCtx(T0);
  const config = testConfig();
  config.port = PORT;
  t.ctx.config = config;
  await syncUsersFromConfig(t.db, config, t.clock);
  const app = await buildApp(t.ctx);
  await app.listen({ host: '127.0.0.1', port: PORT });
  const cookie = cookieFor(t, USER_ID);
  const c = await fetch(`${BASE}/api/agent/conversations`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'x-agenda-csrf': '1' },
  });
  const { id } = (await c.json()) as { id: string };
  return { t, app, cookie, conv: id };
}

async function readAllEvents(h: Harness, text: string): Promise<string[]> {
  const res = await fetch(`${BASE}/api/agent/conversations/${h.conv}/messages`, {
    method: 'POST',
    headers: {
      cookie: h.cookie,
      origin: ORIGIN,
      'x-agenda-csrf': '1',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ text, view: { name: 'day', date: '2026-11-09' } }),
  });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const events: string[] = [];
  const rd = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    for (;;) {
      const i = buf.indexOf('\n\n');
      if (i < 0) break;
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = block.split('\n').find((l) => l.startsWith('event: '));
      if (ev) events.push(ev.slice(7));
    }
  }
  return events;
}

describe('SSE 生命周期（真实 TCP）', () => {
  let h: Harness;
  let mock: MockLlm | null = null;

  beforeAll(async () => {
    h = await listen();
  });
  afterAll(async () => {
    if (mock) await mock.close();
    await h.app.close();
  });

  it('多轮慢回合（请求体读完后仍在流式）事件完整送达', async () => {
    mock = await startMockLlm([
      { delayMs: 150, ...toolCallTurn({ id: 'x1', name: 'list_projects', args: ['{}'] }) },
      {
        delayMs: 150,
        ...toolCallTurn({ id: 'x2', name: 'free_slots', args: ['{"date":"2026-11-09"}'] }),
      },
      { delayMs: 150, ...textTurn('都查好了') },
    ]);
    h.t.ctx.config.llm = { baseUrl: mock.url, apiKey: 'k', model: 'm', timeoutMs: 10000 };
    const events = await readAllEvents(h, '查一下再回答');
    expect(events).toEqual(['tool', 'tool', 'tool', 'tool', 'delta', 'done']);
  });

  it('客户端断开：回合中止、锁释放、已写入消息保留（07 §4.7）', async () => {
    mock = await startMockLlm([
      { delayMs: 500, events: [{ content: '你永远收不到' }, { finish: 'stop' }] },
      textTurn('第二次正常'),
    ]);
    h.t.ctx.config.llm = { baseUrl: mock.url, apiKey: 'k', model: 'm', timeoutMs: 10000 };
    const ac = new AbortController();
    const p = fetch(`${BASE}/api/agent/conversations/${h.conv}/messages`, {
      method: 'POST',
      headers: {
        cookie: h.cookie,
        origin: ORIGIN,
        'x-agenda-csrf': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text: '第一条', view: { name: 'day', date: '2026-11-09' } }),
      signal: ac.signal,
    });
    await p; // 响应头到达
    ac.abort(); // 客户端断开
    await new Promise((r) => setTimeout(r, 900));
    const events = await readAllEvents(h, '第二条');
    expect(events).toContain('done');
    const rows = h.t.db
      .prepare(
        "SELECT COUNT(*) AS c FROM agent_messages WHERE conversation_id = ? AND role='user'",
      )
      .get(h.conv) as { c: number };
    expect(rows.c).toBe(3); // 断开回合的 user 消息保留（含上一用例的 1 条）
  });
});
