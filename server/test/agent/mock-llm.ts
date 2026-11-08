/**
 * 模拟 LLM（docs/10 Phase 4 测试 2）：本地 HTTP 服务器，返回预先写好的
 * OpenAI 兼容 SSE 分片。每个请求消费一个 turn；turn 是 delta 事件列表。
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export type DeltaEvent =
  | { content?: string; reasoning?: string }
  | { toolCall: { index: number; id?: string; name?: string; args?: string } }
  | { finish: string }
  | { usage: { prompt_tokens: number; completion_tokens: number } };

export type MockTurn = {
  /** 收到请求后延迟毫秒（用于并发 409 测试） */
  delayMs?: number;
  events: DeltaEvent[];
  /** 直接返回状态码（模拟 500） */
  status?: number;
};

export type MockLlm = {
  url: string;
  requests: { body: Record<string, unknown> }[];
  close(): Promise<void>;
};

export async function startMockLlm(turns: MockTurn[]): Promise<MockLlm> {
  const requests: MockLlm['requests'] = [];
  let i = 0;
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += String(c)));
    req.on('end', () => {
      requests.push({ body: JSON.parse(raw || '{}') as Record<string, unknown> });
      const turn = turns[Math.min(i, turns.length - 1)]!;
      i++;
      if (turn.status && turn.status >= 400) {
        res.writeHead(turn.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'mock failure' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (obj: unknown): void => {
        res.write(`data: ${JSON.stringify(obj)}\n\n`);
      };
      const flush = async (): Promise<void> => {
        for (const ev of turn.events) {
          if ('content' in ev && ev.content !== undefined)
            send({ choices: [{ delta: { content: ev.content }, finish_reason: null }] });
          else if ('reasoning' in ev && ev.reasoning !== undefined)
            send({ choices: [{ delta: { reasoning_content: ev.reasoning }, finish_reason: null }] });
          else if ('toolCall' in ev) {
            const t = ev.toolCall;
            send({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: t.index,
                        ...(t.id ? { id: t.id } : {}),
                        type: 'function',
                        function: {
                          ...(t.name ? { name: t.name } : {}),
                          ...(t.args !== undefined ? { arguments: t.args } : {}),
                        },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            });
          } else if ('finish' in ev)
            send({ choices: [{ delta: {}, finish_reason: ev.finish }] });
          else if ('usage' in ev) send({ choices: [], usage: ev.usage });
        }
        res.write('data: [DONE]\n\n');
        res.end();
      };
      if (turn.delayMs) setTimeout(flush, turn.delayMs);
      else void flush();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      ),
  };
}

/** 便捷构造：一段文本 + 结束 */
export function textTurn(text: string): MockTurn {
  return { events: [{ content: text }, { finish: 'stop' }] };
}

/** 便捷构造：一个 tool_call（参数按分片下发）+ finish_reason=tool_calls */
export function toolCallTurn(
  call: { id: string; name: string; args: string[] },
  preludeText = '',
): MockTurn {
  const events: DeltaEvent[] = [];
  if (preludeText) events.push({ content: preludeText });
  call.args.forEach((a, idx) =>
    events.push({
      toolCall: {
        index: 0,
        ...(idx === 0 ? { id: call.id, name: call.name } : {}),
        args: a,
      },
    }),
  );
  events.push({ finish: 'tool_calls' });
  return { events };
}
