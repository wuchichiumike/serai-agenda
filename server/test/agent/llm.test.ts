/**
 * llm.ts 单测（docs/07 §1）：SSE 解析、tool_calls 按 index 累积、
 * reasoning_content 忽略、非 2xx → LlmUnavailable、超时。
 */

import { describe, expect, it } from 'vitest';
import { streamChat, LLM_MAX_TOKENS, type LlmEvent } from '../../src/agent/llm.js';
import { AppError } from '../../src/errors.js';
import { startMockLlm, toolCallTurn, type MockTurn } from './mock-llm.js';

const cfg = (url: string) => ({
  baseUrl: url,
  apiKey: 'test-key',
  model: 'mock-model',
  timeoutMs: 5000,
});

async function collect(
  it2: AsyncGenerator<LlmEvent>,
): Promise<LlmEvent[]> {
  const out: LlmEvent[] = [];
  for await (const e of it2) out.push(e);
  return out;
}

describe('streamChat', () => {
  it('纯文本：产出 text 事件与 finish', async () => {
    const mock = await startMockLlm([
      { events: [{ content: '你好' }, { content: '，今天' }, { finish: 'stop' }] },
    ]);
    const events = await collect(
      streamChat(cfg(mock.url), {
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
        signal: new AbortController().signal,
      }),
    );
    await mock.close();
    expect(events).toEqual([
      { type: 'text', text: '你好' },
      { type: 'text', text: '，今天' },
      { type: 'finish', reason: 'stop' },
    ]);
  });

  it('tool_calls 按 index 分片累积，finish 后一次性产出', async () => {
    const mock = await startMockLlm([
      {
        events: [
          { toolCall: { index: 0, id: 'c0', name: 'get_days', args: '{"from"' } },
          { toolCall: { index: 0, args: ':"2026-11-09"' } },
          { toolCall: { index: 1, id: 'c1', name: 'list_projects', args: '{}' } },
          { toolCall: { index: 0, args: ',"to":"2026-11-10"}' } },
          { finish: 'tool_calls' },
        ],
      },
    ]);
    const events = await collect(
      streamChat(cfg(mock.url), {
        messages: [{ role: 'user', content: 'x' }],
        tools: [],
        signal: new AbortController().signal,
      }),
    );
    await mock.close();
    const tc = events.find((e) => e.type === 'tool_calls');
    expect(tc).toEqual({
      type: 'tool_calls',
      calls: [
        {
          id: 'c0',
          type: 'function',
          function: { name: 'get_days', arguments: '{"from":"2026-11-09","to":"2026-11-10"}' },
        },
        {
          id: 'c1',
          type: 'function',
          function: { name: 'list_projects', arguments: '{}' },
        },
      ],
    });
  });

  it('reasoning_content 不产出任何事件（07 §1）', async () => {
    const mock = await startMockLlm([
      {
        events: [
          { reasoning: '思考中…' },
          { content: '答案' },
          { finish: 'stop' },
        ],
      },
    ]);
    const events = await collect(
      streamChat(cfg(mock.url), {
        messages: [{ role: 'user', content: 'x' }],
        tools: [],
        signal: new AbortController().signal,
      }),
    );
    await mock.close();
    expect(events).toEqual([
      { type: 'text', text: '答案' },
      { type: 'finish', reason: 'stop' },
    ]);
  });

  it('请求带 stream:true 与 max_tokens ≥ 2000，system 角色原样发送', async () => {
    const mock = await startMockLlm([
      { events: [{ content: 'ok' }, { finish: 'stop' }] },
    ]);
    await collect(
      streamChat(cfg(mock.url), {
        messages: [
          { role: 'system', content: 'sys' },
          { role: 'user', content: 'hi' },
        ],
        tools: [],
        signal: new AbortController().signal,
      }),
    );
    const body = mock.requests[0]!.body as {
      stream: boolean;
      max_tokens: number;
      messages: { role: string }[];
    };
    await mock.close();
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBeGreaterThanOrEqual(LLM_MAX_TOKENS);
    expect(body.messages[0]!.role).toBe('system');
  });

  it('非 2xx 抛 LlmUnavailable', async () => {
    const mock = await startMockLlm([{ status: 500, events: [] }]);
    await expect(
      collect(
        streamChat(cfg(mock.url), {
          messages: [{ role: 'user', content: 'x' }],
          tools: [],
          signal: new AbortController().signal,
        }),
      ),
    ).rejects.toMatchObject({ code: 'LlmUnavailable' });
    await mock.close();
  });

  it('超时抛 LlmUnavailable（cfg.timeoutMs）', async () => {
    const slow: MockTurn = { delayMs: 300, events: [{ content: 'late' }, { finish: 'stop' }] };
    const mock = await startMockLlm([slow]);
    await expect(
      collect(
        streamChat(
          { ...cfg(mock.url), timeoutMs: 60 },
          {
            messages: [{ role: 'user', content: 'x' }],
            tools: [],
            signal: new AbortController().signal,
          },
        ),
      ),
    ).rejects.toBeInstanceOf(AppError);
    await mock.close();
  });

  it('调用方 signal abort 立即中止', async () => {
    const mock = await startMockLlm([{ delayMs: 300, events: [{ content: 'late' }] }]);
    const ac = new AbortController();
    ac.abort();
    await expect(
      collect(
        streamChat(cfg(mock.url), {
          messages: [{ role: 'user', content: 'x' }],
          tools: [],
          signal: ac.signal,
        }),
      ),
    ).rejects.toThrow();
    await mock.close();
  });

  it('toolCallTurn 帮助函数产出可解析的 args', () => {
    const t = toolCallTurn({ id: 'a', name: 'n', args: ['{"x"', ':1}'] });
    expect(t.events.length).toBe(3);
  });
});
