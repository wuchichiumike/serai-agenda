/**
 * LLM 客户端（docs/07 §1）。只支持 OpenAI 兼容的 POST {LLM_BASE_URL}/chat/completions，
 * stream: true + tools，不引入 SDK，fetch + SSE 解析。
 *
 * 实测记录（07 §1，Tencent Cloud deepseek/deepseek-flash）：
 * - 推理模型：delta 里的 reasoning_content 计入 max_tokens 且【不转发前端、不入库】；
 *   每轮 max_tokens 至少 LLM_MAX_TOKENS=2000（doctor 连通性检查至少 64）。
 * - 系统提示用 system 角色（该 provider 不支持 developer 角色）。
 * - tool_calls 按 index 分片下发，收到 finish_reason 后一次性产出。
 * - 非 2xx / 网络错误抛 AppError('LlmUnavailable')，不重试。
 * - 日志只记 token 用量和耗时，不记 apiKey / messages。
 */

import type { Config } from '../config.js';
import type { Logger } from '../ctx.js';
import { AppError } from '../errors.js';

export type LlmConfig = NonNullable<Config['llm']>;

export type ChatMsg = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
};

export type ToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

export type ToolSpec = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type LlmEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_calls'; calls: ToolCall[] }
  | { type: 'finish'; reason: string };

/** 每轮请求的 max_tokens 下限（07 §1 实测：推理 token 计入预算，8 会全被思考吃光） */
export const LLM_MAX_TOKENS = 2000;
/** doctor 连通性检查用的下限（07 §1） */
export const LLM_DOCTOR_MIN_TOKENS = 64;

type PendingCall = { id: string; name: string; args: string };

export async function* streamChat(
  cfg: LlmConfig,
  req: {
    messages: ChatMsg[];
    tools: ToolSpec[];
    signal: AbortSignal;
    log?: Logger;
    maxTokens?: number;
  },
): AsyncGenerator<LlmEvent> {
  const maxTokens = Math.max(LLM_MAX_TOKENS, req.maxTokens ?? 0);
  const signal = AbortSignal.any([AbortSignal.timeout(cfg.timeoutMs), req.signal]);
  const started = Date.now();

  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: req.messages,
        tools: req.tools.length ? req.tools : undefined,
        stream: true,
        max_tokens: maxTokens,
      }),
      signal,
    });
  } catch (e) {
    if (req.signal.aborted) throw asAbort(e);
    throw new AppError('LlmUnavailable', 'LLM 服务不可达', {
      reason: e instanceof Error ? e.name : String(e),
    });
  }
  if (!res.ok || !res.body) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 200);
    } catch {
      /* 读取失败不影响抛错 */
    }
    throw new AppError('LlmUnavailable', `LLM 返回 ${res.status}`, { detail });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const calls = new Map<number, PendingCall>();
  let finishReason = '';
  let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;

  const flushCalls = (): ToolCall[] =>
    [...calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(
        ([, c]): ToolCall => ({
          id: c.id,
          type: 'function',
          function: { name: c.name, arguments: c.args },
        }),
      );

  try {
    outer: for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') break outer;
        let chunk: {
          choices?: {
            delta?: {
              content?: string | null;
              tool_calls?: {
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }[];
            };
            finish_reason?: string | null;
          }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        try {
          chunk = JSON.parse(payload);
        } catch {
          continue;
        }
        if (chunk.usage) usage = chunk.usage;
        const ch = chunk.choices?.[0];
        if (!ch) continue;
        const delta = ch.delta;
        // reasoning_content 明确忽略：不转发、不入库（07 §1）
        if (delta?.content) yield { type: 'text', text: delta.content };
        for (const tc of delta?.tool_calls ?? []) {
          const idx = tc.index ?? 0;
          const cur = calls.get(idx) ?? { id: '', name: '', args: '' };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name = tc.function.name;
          if (tc.function?.arguments) cur.args += tc.function.arguments;
          calls.set(idx, cur);
        }
        if (ch.finish_reason) {
          finishReason = ch.finish_reason;
          const list = flushCalls();
          if (list.length) yield { type: 'tool_calls', calls: list };
          break outer;
        }
      }
    }
    // 没有显式 finish_reason 也收尾（部分 provider 直接 [DONE]）
    if (!finishReason) {
      const list = flushCalls();
      if (list.length) {
        finishReason = 'tool_calls';
        yield { type: 'tool_calls', calls: list };
      }
    }
  } catch (e) {
    if (req.signal.aborted || (e as Error)?.name === 'AbortError') throw asAbort(e);
    throw new AppError('LlmUnavailable', 'LLM 流式响应中断', {
      reason: e instanceof Error ? e.message : String(e),
    });
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* 已释放 */
    }
    req.log?.info('agent.llm', {
      model: cfg.model,
      ms: Date.now() - started,
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
      finishReason: finishReason || null,
    });
  }
  yield { type: 'finish', reason: finishReason || 'stop' };
}

function asAbort(e: unknown): unknown {
  return (e as Error)?.name === 'AbortError' ? e : new AppError('LlmUnavailable', 'LLM 请求超时/中止');
}
