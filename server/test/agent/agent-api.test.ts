/**
 * agent HTTP 路由 + 规则模式端到端（docs/04 §3、docs/07 §5—§7）。
 * 覆盖：status/conversations/messages(SSE)/apply/discard、owner-only、
 * 409 并发锁、ProposalStale、撤销联动。
 */

import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { makeApp, ORIGIN, AGENT } from '../http/util.js';
import { applyOps } from '../../src/domain/apply.js';
import { meta } from '../util.js';
import { TODAY } from '../util.js';

const CSRF_HEADERS = { origin: ORIGIN, 'x-agenda-csrf': '1' };

type SseEvent = { event: string; data: Record<string, unknown> };

function parseSse(payload: string): SseEvent[] {
  const out: SseEvent[] = [];
  for (const block of payload.split('\n\n')) {
    const evLine = block.split('\n').find((l) => l.startsWith('event: '));
    const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
    if (evLine && dataLine)
      out.push({ event: evLine.slice(7), data: JSON.parse(dataLine.slice(6)) as Record<string, unknown> });
  }
  return out;
}

async function ownerCookie(a: Awaited<ReturnType<typeof makeApp>>): Promise<string> {
  const { cookie } = await a.loginCookie();
  return cookie;
}

async function newConversation(a: Awaited<ReturnType<typeof makeApp>>, cookie: string): Promise<string> {
  const r = await a.inject({
    method: 'POST',
    url: '/api/agent/conversations',
    headers: { cookie, ...CSRF_HEADERS },
  });
  expect(r.statusCode).toBe(201);
  return (r.json() as { id: string }).id;
}

async function send(
  a: Awaited<ReturnType<typeof makeApp>>,
  cookie: string,
  convId: string,
  text: string,
  view: { name: string; date: string } = { name: 'day', date: TODAY },
): Promise<{ status: number; events: SseEvent[]; contentType: string }> {
  const r = await a.inject({
    method: 'POST',
    url: `/api/agent/conversations/${convId}/messages`,
    headers: { cookie, ...CSRF_HEADERS, 'content-type': 'application/json' },
    payload: { text, view },
  });
  return {
    status: r.statusCode,
    events: r.headers['content-type']?.toString().includes('text/event-stream')
      ? parseSse(r.payload)
      : [],
    contentType: String(r.headers['content-type'] ?? ''),
  };
}

describe('GET /api/agent/status', () => {
  it('无 LLM 配置 → rules；有 → llm + model', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    let r = await a.inject({ method: 'GET', url: '/api/agent/status', headers: { cookie } });
    expect(r.json()).toEqual({ mode: 'rules', name: '' });
    a.t.ctx.config.llm = { baseUrl: 'http://x/v1', apiKey: 'k', model: 'deepseek-test', timeoutMs: 5000 };
    r = await a.inject({ method: 'GET', url: '/api/agent/status', headers: { cookie } });
    expect(r.json()).toEqual({ mode: 'llm', model: 'deepseek-test', name: '' });
    await a.app.close();
  });

  it('agent 角色 403；未登录 401（qa t5 钉死：不得 2xx）', async () => {
    const a = await makeApp({ agent: true });
    let r = await a.inject({ method: 'GET', url: '/api/agent/status' });
    expect(r.statusCode).toBe(401);
    const { token } = await a.loginToken(AGENT.username, AGENT.password);
    for (const url of [
      '/api/agent/status',
      '/api/agent/conversations',
      `/api/agent/proposals/${randomUUID()}/apply`,
    ]) {
      r = await a.inject({ method: url.includes('/apply') ? 'POST' : 'GET', url, headers: { authorization: `Bearer ${token}` } });
      expect(r.statusCode).toBe(403);
    }
    await a.app.close();
  });
});

describe('会话与规则模式回合', () => {
  it('查询句：delta + done，无提案；会话标题取首条前 20 字', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const conv = await newConversation(a, cookie);
    applyOps(
      a.t.ctx,
      [{ op: 'slot.set', date: '2026-11-10', hour: 15, text: '和导师 1:1' }],
      meta({ userId: (a.db.prepare("SELECT id FROM users WHERE username='testuser'").get() as { id: string }).id }),
    );
    const res = await send(a, cookie, conv, '明天有什么安排');
    expect(res.status).toBe(200);
    expect(res.contentType).toContain('text/event-stream');
    const kinds = res.events.map((e) => e.event);
    expect(kinds).toEqual(['delta', 'done']);
    expect(String(res.events[0]!.data['text'])).toContain('和导师 1:1');
    const convs = (
      await a.inject({ method: 'GET', url: '/api/agent/conversations', headers: { cookie } })
    ).json() as { id: string; title: string }[];
    expect(convs.find((c) => c.id === conv)?.title).toBe('明天有什么安排');
    // GET 会话：只返回 user + assistant
    const detail = (
      await a.inject({ method: 'GET', url: `/api/agent/conversations/${conv}`, headers: { cookie } })
    ).json() as { messages: { role: string }[]; proposals: unknown[] };
    expect(detail.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(detail.proposals).toEqual([]);
    await a.app.close();
  });

  it('写句：proposal 事件 → apply 写入 source=web-agent → undo 置 undone', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const conv = await newConversation(a, cookie);
    const uid = (a.db.prepare("SELECT id FROM users WHERE username='testuser'").get() as { id: string }).id;
    applyOps(a.t.ctx, [{ op: 'slot.set', date: TODAY, hour: 15, text: '评审会' }], meta({ userId: uid }));
    const res = await send(a, cookie, conv, '取消今天15点');
    const proposal = res.events.find((e) => e.event === 'proposal')!.data as {
      id: string;
      status: string;
      preview: unknown[];
    };
    expect(proposal.status).toBe('pending');
    expect(proposal.preview).toHaveLength(1);
    const done = res.events.find((e) => e.event === 'done')!.data as { messageId: string };

    const r = await a.inject({
      method: 'POST',
      url: `/api/agent/proposals/${proposal.id}/apply`,
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(r.statusCode).toBe(200);
    const { changeId, scopes } = r.json() as { changeId: string; scopes: string[] };
    expect(changeId).toBeTruthy();
    expect(scopes).toContain(`day:${TODAY}`);
    const ch = a.db.prepare('SELECT source, proposal_id FROM changes WHERE id = ?').get(changeId) as {
      source: string;
      proposal_id: string;
    };
    expect(ch.source).toBe('web-agent');
    expect(ch.proposal_id).toBe(proposal.id);
    const slot = a.db.prepare('SELECT text FROM slots WHERE date = ? AND hour = ?').get(TODAY, 15) as
      | { text: string }
      | undefined;
    expect(!slot || slot.text === '').toBe(true);

    // 撤销走既有 /api/changes/:id/undo，提案联动 undone（03 §8）
    const u = await a.inject({
      method: 'POST',
      url: `/api/changes/${changeId}/undo`,
      headers: { cookie, ...CSRF_HEADERS, 'content-type': 'application/json' },
      payload: {},
    });
    expect(u.statusCode).toBe(200);
    const p = a.db.prepare('SELECT status FROM proposals WHERE id = ?').get(proposal.id) as { status: string };
    expect(p.status).toBe('undone');
    const restored = a.db.prepare('SELECT text FROM slots WHERE date = ? AND hour = ?').get(TODAY, 15) as {
      text: string;
    };
    expect(restored.text).toBe('评审会');
    // done 的 messageId 是 assistant 消息
    const m = a.db.prepare('SELECT role, meta FROM agent_messages WHERE id = ?').get(done.messageId) as {
      role: string;
      meta: string;
    };
    expect(m.role).toBe('assistant');
    expect(JSON.parse(m.meta).proposalId).toBe(proposal.id);
    await a.app.close();
  });

  it('stale：提案生成后同格被网页改动 → apply 409 ProposalStale，状态 stale', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const conv = await newConversation(a, cookie);
    const uid = (a.db.prepare("SELECT id FROM users WHERE username='testuser'").get() as { id: string }).id;
    applyOps(a.t.ctx, [{ op: 'slot.set', date: TODAY, hour: 15, text: '评审会' }], meta({ userId: uid }));
    const res = await send(a, cookie, conv, '把今天15点改成线上会议');
    const proposal = res.events.find((e) => e.event === 'proposal')!.data as { id: string };
    // 网页上改了同一格
    applyOps(a.t.ctx, [{ op: 'slot.set', date: TODAY, hour: 15, text: '改期到周四' }], meta({ userId: uid }));
    const r = await a.inject({
      method: 'POST',
      url: `/api/agent/proposals/${proposal.id}/apply`,
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(r.statusCode).toBe(409);
    expect((r.json() as { error: { code: string } }).error.code).toBe('ProposalStale');
    const p = a.db.prepare('SELECT status FROM proposals WHERE id = ?').get(proposal.id) as { status: string };
    expect(p.status).toBe('stale');
    // 重复 apply → Conflict（非 pending）
    const r2 = await a.inject({
      method: 'POST',
      url: `/api/agent/proposals/${proposal.id}/apply`,
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(r2.statusCode).toBe(409);
    expect((r2.json() as { error: { code: string } }).error.code).toBe('Conflict');
    await a.app.close();
  });

  it('discard：204 且状态 discarded', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const conv = await newConversation(a, cookie);
    const res = await send(a, cookie, conv, '明天下午3点和导师开会');
    const proposal = res.events.find((e) => e.event === 'proposal')!.data as { id: string };
    const r = await a.inject({
      method: 'POST',
      url: `/api/agent/proposals/${proposal.id}/discard`,
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(r.statusCode).toBe(204);
    const p = a.db.prepare('SELECT status FROM proposals WHERE id = ?').get(proposal.id) as { status: string };
    expect(p.status).toBe('discarded');
    await a.app.close();
  });

  it('校验：text 超 2000 字 → 400；会话不存在（GET）→ 404', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const conv = await newConversation(a, cookie);
    const r = await a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${conv}/messages`,
      headers: { cookie, ...CSRF_HEADERS, 'content-type': 'application/json' },
      payload: { text: '啊'.repeat(2001), view: { name: 'day', date: TODAY } },
    });
    expect(r.statusCode).toBe(400);
    const g = await a.inject({
      method: 'GET',
      url: `/api/agent/conversations/${randomUUID()}`,
      headers: { cookie },
    });
    expect(g.statusCode).toBe(404);
    await a.app.close();
  });

  it('并发：同会话第二个回合 → 409（07 §7 进程内锁）', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const conv = await newConversation(a, cookie);
    // 用慢速 mock LLM 让第一个回合挂起
    const { startMockLlm, textTurn } = await import('./mock-llm.js');
    const mock = await startMockLlm([{ delayMs: 120, events: textTurn('好的').events }]);
    a.t.ctx.config.llm = { baseUrl: mock.url, apiKey: 'k', model: 'm', timeoutMs: 5000 };
    const p1 = a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${conv}/messages`,
      headers: { cookie, ...CSRF_HEADERS, 'content-type': 'application/json' },
      payload: { text: '第一条', view: { name: 'day', date: TODAY } },
    });
    await new Promise((r) => setTimeout(r, 30));
    const r2 = await a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${conv}/messages`,
      headers: { cookie, ...CSRF_HEADERS, 'content-type': 'application/json' },
      payload: { text: '第二条', view: { name: 'day', date: TODAY } },
    });
    expect(r2.statusCode).toBe(409);
    expect((r2.json() as { error: { code: string } }).error.code).toBe('Conflict');
    const r1 = await p1;
    expect(r1.statusCode).toBe(200);
    // 锁已释放：可以再来
    const r3 = await a.inject({
      method: 'POST',
      url: `/api/agent/conversations/${conv}/messages`,
      headers: { cookie, ...CSRF_HEADERS, 'content-type': 'application/json' },
      payload: { text: '第三条', view: { name: 'day', date: TODAY } },
    });
    expect(r3.statusCode).toBe(200);
    await mock.close();
    await a.app.close();
  });
});

describe('persona 命名（status + 模拟 LLM 回合）', () => {
  it('status 返回 persona.name；规则模式也返回', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const { setPersona } = await import('../../src/agent/persona.js');
    setPersona(a.db, a.t.clock, { name: '小爱' });
    const r = await a.inject({ method: 'GET', url: '/api/agent/status', headers: { cookie } });
    expect(r.json()).toEqual({ mode: 'rules', name: '小爱' });
    await a.app.close();
  });

  it('「以后你就叫小爱」→ update_persona 写库 → 下一回合 system prompt 含「小爱」', async () => {
    const a = await makeApp();
    const cookie = await ownerCookie(a);
    const conv = await newConversation(a, cookie);
    const { startMockLlm, toolCallTurn, textTurn } = await import('./mock-llm.js');
    const mock = await startMockLlm([
      toolCallTurn({
        id: 'p1',
        name: 'update_persona',
        args: ['{"name":"小爱"', ',"reason":"用户要求改名"}'],
      }),
      textTurn('好的，以后我就叫小爱。'),
      textTurn('小爱在呢。'),
    ]);
    a.t.ctx.config.llm = { baseUrl: mock.url, apiKey: 'k', model: 'm', timeoutMs: 5000 };

    const res1 = await send(a, cookie, conv, '以后你就叫小爱');
    const kinds = res1.events.map((e) => e.event);
    expect(kinds).toEqual(['tool', 'tool', 'delta', 'done']);
    const { getPersona } = await import('../../src/agent/persona.js');
    expect(getPersona(a.db).name).toBe('小爱');
    // 第一回合的 system prompt 还是未命名文案
    const sys0 = (mock.requests[0]!.body as { messages: { role: string; content: string }[] })
      .messages[0]!;
    expect(sys0.role).toBe('system');
    expect(sys0.content).toContain('目前还没有名字');

    const st = await a.inject({ method: 'GET', url: '/api/agent/status', headers: { cookie } });
    expect((st.json() as { name: string }).name).toBe('小爱');

    await send(a, cookie, conv, '小爱你在吗');
    // 第一回合内有两次 HTTP 请求（tool_call 轮 + 文本轮），第二回合 = requests[2]
    const sys1 = (mock.requests[2]!.body as { messages: { role: string; content: string }[] })
      .messages[0]!;
    expect(sys1.content).toContain('你是「小爱」，SerAI Agenda 的日程助理（Agenda Assistant）');
    expect(sys1.content).not.toContain('目前还没有名字');

    await mock.close();
    await a.app.close();
  });
});
