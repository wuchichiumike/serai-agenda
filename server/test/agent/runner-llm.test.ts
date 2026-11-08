/**
 * LLM 模式回合（docs/10 Phase 4 测试 2）：模拟 LLM 服务器覆盖
 * 纯文本 / 先读后提案 / 参数非法自纠 / 超 6 轮截断 / 500 → error 事件。
 */

import { describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from '../http/util.js';
import { TODAY } from '../util.js';
import { startMockLlm, textTurn, toolCallTurn, type MockTurn } from './mock-llm.js';

const CSRF_HEADERS = { origin: ORIGIN, 'x-agenda-csrf': '1' };

type SseEvent = { event: string; data: Record<string, unknown> };

function parseSse(payload: string): SseEvent[] {
  const out: SseEvent[] = [];
  for (const block of payload.split('\n\n')) {
    const evLine = block.split('\n').find((l) => l.startsWith('event: '));
    const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
    if (evLine && dataLine)
      out.push({
        event: evLine.slice(7),
        data: JSON.parse(dataLine.slice(6)) as Record<string, unknown>,
      });
  }
  return out;
}

async function setup(turns: MockTurn[]): Promise<{
  a: Awaited<ReturnType<typeof makeApp>>;
  cookie: string;
  conv: string;
  mock: Awaited<ReturnType<typeof startMockLlm>>;
}> {
  const a = await makeApp();
  const { cookie } = await a.loginCookie();
  const r = await a.inject({
    method: 'POST',
    url: '/api/agent/conversations',
    headers: { cookie, ...CSRF_HEADERS },
  });
  const conv = (r.json() as { id: string }).id;
  const mock = await startMockLlm(turns);
  a.t.ctx.config.llm = { baseUrl: mock.url, apiKey: 'sk-mock', model: 'mock-model', timeoutMs: 5000 };
  return { a, cookie, conv, mock };
}

async function send(
  a: Awaited<ReturnType<typeof makeApp>>,
  cookie: string,
  conv: string,
  text: string,
): Promise<SseEvent[]> {
  const r = await a.inject({
    method: 'POST',
    url: `/api/agent/conversations/${conv}/messages`,
    headers: { cookie, ...CSRF_HEADERS, 'content-type': 'application/json' },
    payload: { text, view: { name: 'day', date: TODAY } },
  });
  return parseSse(r.payload);
}

describe('LLM 回合（模拟服务器）', () => {
  it('纯文本回复：delta 转发 + done；reasoning 不转发；消息入库', async () => {
    const { a, cookie, conv, mock } = await setup([
      {
        events: [
          { reasoning: '内部思考，不该出现' },
          { content: '你好' },
          { content: '，我在' },
          { finish: 'stop' },
          { usage: { prompt_tokens: 10, completion_tokens: 2 } },
        ],
      },
    ]);
    const events = await send(a, cookie, conv, '你好');
    expect(events.map((e) => e.event)).toEqual(['delta', 'delta', 'done']);
    expect(events[0]!.data['text']).toBe('你好');
    expect(JSON.stringify(events)).not.toContain('内部思考');
    // 日志只记用量与耗时，不记 messages / apiKey
    const reqBody = mock.requests[0]!.body as { messages: { role: string; content: string }[] };
    expect(reqBody.messages[0]!.role).toBe('system');
    expect(reqBody.messages[0]!.content).toContain('SerAI Agenda');
    expect(reqBody.messages[1]!.content).toBe('你好');
    const msgs = a.db
      .prepare('SELECT role, content FROM agent_messages WHERE conversation_id = ? ORDER BY seq')
      .all(conv) as { role: string; content: string }[];
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(msgs[1]!.content).toBe('你好，我在');
    await mock.close();
    await a.app.close();
  });

  it('先读后提案：tool start/done → proposal → 文本 → done；tool 消息入库不返回前端', async () => {
    const { a, cookie, conv, mock } = await setup([
      toolCallTurn({ id: 't1', name: 'get_day_detail', args: ['{"date"', `:"${TODAY}"}`] }),
      toolCallTurn({
        id: 't2',
        name: 'propose_changes',
        args: [
          '{"summary":"下午加会","ops":[{"op":"slot.set","date":"',
          `${TODAY}","hour":15,"text":"和导师开会"}]}`,
        ],
      }),
      textTurn('已生成提案，请在右侧确认。'),
    ]);
    const events = await send(a, cookie, conv, '今天下午3点和导师开会');
    const kinds = events.map((e) => e.event);
    expect(kinds).toEqual([
      'tool',
      'tool',
      'tool',
      'tool',
      'proposal',
      'delta',
      'done',
    ]);
    expect(events[0]!.data).toEqual({ name: 'get_day_detail', status: 'start' });
    expect(events[1]!.data).toEqual({ name: 'get_day_detail', status: 'done' });
    expect(events[3]!.data).toEqual({ name: 'propose_changes', status: 'done' });
    const proposal = events[4]!.data as { id: string; status: string; preview: unknown[] };
    expect(proposal.status).toBe('pending');
    expect(proposal.preview).toHaveLength(1);

    // 第二轮请求带上了 tool 结果
    const round2 = mock.requests[1]!.body as { messages: { role: string }[] };
    expect(round2.messages.some((m) => m.role === 'tool')).toBe(true);

    // apply 成功，change source=web-agent
    const r = await a.inject({
      method: 'POST',
      url: `/api/agent/proposals/${proposal.id}/apply`,
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(r.statusCode).toBe(200);
    const { changeId } = r.json() as { changeId: string };
    const ch = a.db.prepare('SELECT source FROM changes WHERE id = ?').get(changeId) as { source: string };
    expect(ch.source).toBe('web-agent');

    // GET 会话：tool 消息不返回；assistant 的 meta.proposalId 指向提案
    const detail = (
      await a.inject({ method: 'GET', url: `/api/agent/conversations/${conv}`, headers: { cookie } })
    ).json() as {
      messages: { role: string; meta: { proposalId?: string } }[];
      proposals: { id: string; status: string; changeId?: string }[];
    };
    expect(detail.messages.every((m) => m.role !== 'tool')).toBe(true);
    expect(detail.messages.at(-1)!.meta.proposalId).toBe(proposal.id);
    expect(detail.proposals[0]!.status).toBe('applied');
    expect(detail.proposals[0]!.changeId).toBe(changeId);
    await mock.close();
    await a.app.close();
  });

  it('tool 参数非法 → 模型自纠：第二轮收到 error 后成功提案', async () => {
    const { a, cookie, conv, mock } = await setup([
      toolCallTurn({
        id: 'b1',
        name: 'propose_changes',
        args: ['{"summary":"坏日期","ops":[{"op":"slot.set","date":"2026-02-30","hour":9,"text":"x"}]}'],
      }),
      toolCallTurn({
        id: 'b2',
        name: 'propose_changes',
        args: [`{"summary":"好日期","ops":[{"op":"slot.set","date":"${TODAY}","hour":9,"text":"x"}]}`],
      }),
      textTurn('已修正日期并生成提案。'),
    ]);
    const events = await send(a, cookie, conv, '安排一下');
    const toolEvents = events.filter((e) => e.event === 'tool');
    expect(toolEvents.map((e) => e.data['status'])).toEqual(['start', 'error', 'start', 'done']);
    const proposals = events.filter((e) => e.event === 'proposal');
    expect(proposals).toHaveLength(1);
    // 第一条 tool 消息内容是 error JSON
    const round2 = mock.requests[1]!.body as { messages: { role: string; content: string }[] };
    const toolMsg = round2.messages.find((m) => m.role === 'tool')!;
    expect(toolMsg.content).toContain('invalid date');
    await mock.close();
    await a.app.close();
  });

  it('超过 6 轮工具调用被截断', async () => {
    const loop: MockTurn[] = Array.from({ length: 8 }, (_, i) =>
      toolCallTurn({ id: `l${i}`, name: 'list_projects', args: ['{}'] }),
    );
    const { a, cookie, conv, mock } = await setup(loop);
    const events = await send(a, cookie, conv, '一直查');
    expect(mock.requests.length).toBe(6);
    const deltas = events.filter((e) => e.event === 'delta');
    expect(deltas.at(-1)!.data['text']).toBe('这次请求比较复杂，我先停在这里');
    expect(events.at(-1)!.event).toBe('done');
    await mock.close();
    await a.app.close();
  });

  it('LLM 返回 500 → 前端收到 error 事件（LlmUnavailable）', async () => {
    const { a, cookie, conv, mock } = await setup([{ status: 500, events: [] }]);
    const events = await send(a, cookie, conv, '你好');
    expect(events.map((e) => e.event)).toEqual(['error']);
    expect(events[0]!.data['code']).toBe('LlmUnavailable');
    // user 消息保留（07 §4.7）
    const n = (
      a.db
        .prepare("SELECT COUNT(*) AS c FROM agent_messages WHERE conversation_id = ? AND role='user'")
        .get(conv) as { c: number }
    ).c;
    expect(n).toBe(1);
    await mock.close();
    await a.app.close();
  });

  it('历史窗口：构造 25 条历史后请求只带最近 20 条 + 当前 user', async () => {
    const { a, cookie, conv, mock } = await setup([textTurn('ok')]);
    for (let i = 0; i < 12; i++) await send(a, cookie, conv, `消息${i}`);
    const before = mock.requests.length;
    await send(a, cookie, conv, '最后一条');
    const body = mock.requests[before]!.body as { messages: { role: string }[] };
    // system + 20 历史 + 当前 user
    expect(body.messages).toHaveLength(22);
    expect(body.messages[0]!.role).toBe('system');
    expect(body.messages.at(-1)!.role).toBe('user');
    await mock.close();
    await a.app.close();
  });
});
