/**
 * 回合执行（docs/07 §4）与消息存储（02 agent_messages）。
 * runTurn 负责：写 user 消息 → 无 LLM 走 rules，有 LLM 走最多 6 轮工具循环；
 * 所有 assistant/tool 消息按原样入库，供下一轮按最近 20 条还原上下文。
 */

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { todayYmd, type ChatMessage, type ProposalView } from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { AppError } from '../errors.js';
import { buildSystemPrompt } from './prompt.js';
import { getPersona } from './persona.js';
import { streamChat, type ChatMsg, type ToolCall } from './llm.js';
import { runTool, toolSpecs, type TurnState } from './tools.js';
import { runRulesTurn } from './rules.js';
import type { SseStream } from '../http/sse.js';

/** 每回合送给 LLM 的历史消息条数上限（07 §4.3） */
export const LLM_HISTORY = 20;
/** 会话最多保留的消息数（07 §7） */
export const MAX_MESSAGES = 200;
/** 单条用户消息最长（07 §7） */
export const MAX_USER_TEXT = 2000;
/** 最多工具轮数（07 §4.4） */
export const MAX_TOOL_ROUNDS = 6;

export type MsgMeta = {
  toolCalls?: ToolCall[];
  toolCallId?: string;
  proposalId?: string;
  viewContext?: { name: string; date: string };
};

export type MsgRole = 'user' | 'assistant' | 'tool';

export function ensureConversation(db: DatabaseSync, id: string, now: number): void {
  db.prepare(
    `INSERT INTO agent_conversations(id, created_at, updated_at, title)
     VALUES (?, ?, ?, '') ON CONFLICT(id) DO NOTHING`,
  ).run(id, now, now);
}

export function conversationExists(db: DatabaseSync, id: string): boolean {
  return Boolean(
    db.prepare('SELECT 1 AS x FROM agent_conversations WHERE id = ?').get(id),
  );
}

export function appendMessage(
  ctx: AppCtx,
  conversationId: string,
  role: MsgRole,
  content: string,
  meta: MsgMeta,
): { id: string; seq: number } {
  const db = ctx.db;
  const row = db
    .prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM agent_messages WHERE conversation_id = ?')
    .get(conversationId) as { m: number };
  const seq = row.m + 1;
  const id = randomUUID();
  const now = ctx.clock.now();
  db.prepare(
    `INSERT INTO agent_messages(id, conversation_id, seq, role, content, meta, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, conversationId, seq, role, content, JSON.stringify(meta), now);
  db.prepare('UPDATE agent_conversations SET updated_at = ? WHERE id = ?').run(
    now,
    conversationId,
  );
  // 超出 200 条只保留最近 200 条（07 §7）
  db.prepare(
    'DELETE FROM agent_messages WHERE conversation_id = ? AND seq <= ?',
  ).run(conversationId, seq - MAX_MESSAGES);
  return { id, seq };
}

export function updateMessageMeta(
  db: DatabaseSync,
  messageId: string,
  patch: MsgMeta,
): void {
  const row = db.prepare('SELECT meta FROM agent_messages WHERE id = ?').get(messageId) as
    | { meta: string }
    | undefined;
  if (!row) return;
  const merged = { ...parseMeta(row.meta), ...patch };
  db.prepare('UPDATE agent_messages SET meta = ? WHERE id = ?').run(
    JSON.stringify(merged),
    messageId,
  );
}

function parseMeta(s: string): MsgMeta {
  try {
    return JSON.parse(s) as MsgMeta;
  } catch {
    return {};
  }
}

type MsgRow = {
  id: string;
  seq: number;
  role: MsgRole;
  content: string;
  meta: string;
  created_at: number;
};

/** GET 会话用：只返回 user 与 assistant（04 §3） */
export function listChatMessages(db: DatabaseSync, conversationId: string): ChatMessage[] {
  const rows = db
    .prepare(
      `SELECT id, seq, role, content, meta, created_at FROM agent_messages
       WHERE conversation_id = ? AND role IN ('user','assistant') ORDER BY seq ASC`,
    )
    .all(conversationId) as MsgRow[];
  return rows.map((r) => {
    const meta = parseMeta(r.meta);
    return {
      id: r.id,
      seq: r.seq,
      role: r.role as 'user' | 'assistant',
      content: r.content,
      createdAt: r.created_at,
      meta: {
        ...(meta.proposalId ? { proposalId: meta.proposalId } : {}),
        ...(meta.viewContext ? { viewContext: meta.viewContext } : {}),
      },
    };
  });
}

/** LLM 上下文：seq < beforeSeq 的最近 n 条，按原样还原（含 tool 消息） */
export function loadLlmHistory(
  db: DatabaseSync,
  conversationId: string,
  beforeSeq: number,
  n: number,
): ChatMsg[] {
  const rows = db
    .prepare(
      `SELECT seq, role, content, meta FROM agent_messages
       WHERE conversation_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
    )
    .all(conversationId, beforeSeq, n) as MsgRow[];
  return rows
    .reverse()
    .map((r): ChatMsg | null => {
      const meta = parseMeta(r.meta);
      if (r.role === 'user') return { role: 'user', content: r.content };
      if (r.role === 'tool')
        return {
          role: 'tool',
          content: r.content,
          tool_call_id: meta.toolCallId ?? '',
        };
      if (meta.toolCalls?.length)
        return {
          role: 'assistant',
          content: r.content === '' ? null : r.content,
          tool_calls: meta.toolCalls,
        };
      return { role: 'assistant', content: r.content };
    })
    .filter((m): m is ChatMsg => m !== null);
}

export type RunTurnInput = {
  conversationId: string;
  text: string;
  view: { name: string; date: string };
  userId: string;
};

function toolResultIsError(content: string): boolean {
  try {
    const o = JSON.parse(content) as { error?: unknown };
    return typeof o?.error === 'string';
  } catch {
    return false;
  }
}

export async function runTurn(
  ctx: AppCtx,
  input: RunTurnInput,
  sse: SseStream,
  signal: AbortSignal,
): Promise<void> {
  const now = ctx.clock.now();
  ensureConversation(ctx.db, input.conversationId, now);
  const first = !listChatMessages(ctx.db, input.conversationId).length;
  const userMsg = appendMessage(ctx, input.conversationId, 'user', input.text, {
    viewContext: input.view,
  });
  if (first) {
    ctx.db
      .prepare('UPDATE agent_conversations SET title = ? WHERE id = ?')
      .run(input.text.slice(0, 20), input.conversationId);
  }

  if (!ctx.config.llm) {
    await runRulesTurn(ctx, input, sse);
    return;
  }

  const cfg = ctx.config.llm;
  const today = todayYmd(ctx.clock.now(), ctx.config.tzName);
  const messages: ChatMsg[] = [
    {
      role: 'system',
      content: buildSystemPrompt({
        today,
        tz: ctx.config.tzName,
        view: input.view,
        persona: getPersona(ctx.db),
      }),
    },
    ...loadLlmHistory(ctx.db, input.conversationId, userMsg.seq, LLM_HISTORY),
    { role: 'user', content: input.text },
  ];

  const turn: TurnState = {
    conversationId: input.conversationId,
    messageId: '',
    proposalCount: 0,
  };
  let proposalId: string | null = null;
  let finalText = '';

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let text = '';
    let calls: ToolCall[] = [];
    for await (const ev of streamChat(cfg, { messages, tools: toolSpecs(), signal, log: ctx.log })) {
      if (ev.type === 'text') {
        text += ev.text;
        sse.send('delta', { text: ev.text });
      } else if (ev.type === 'tool_calls') {
        calls = ev.calls;
      }
    }
    if (!calls.length) {
      finalText = text;
      break;
    }
    const asst = appendMessage(ctx, input.conversationId, 'assistant', text, {
      toolCalls: calls,
    });
    turn.messageId = asst.id;
    messages.push({
      role: 'assistant',
      content: text === '' ? null : text,
      tool_calls: calls,
    });
    for (const c of calls) {
      sse.send('tool', { name: c.function.name, status: 'start' });
      let r: { content: string; proposal?: ProposalView };
      try {
        r = await runTool(ctx, c.function.name, c.function.arguments, turn);
      } catch (e) {
        r = {
          content: JSON.stringify({
            error: e instanceof AppError ? e.message : '工具执行失败',
            issues: [],
          }),
        };
      }
      appendMessage(ctx, input.conversationId, 'tool', r.content, { toolCallId: c.id });
      messages.push({ role: 'tool', content: r.content, tool_call_id: c.id });
      sse.send('tool', {
        name: c.function.name,
        status: toolResultIsError(r.content) ? 'error' : 'done',
      });
      if (r.proposal) {
        proposalId = r.proposal.id;
        sse.send('proposal', r.proposal);
      }
    }
    if (round === MAX_TOOL_ROUNDS - 1) {
      finalText = '这次请求比较复杂，我先停在这里';
      sse.send('delta', { text: finalText });
    }
  }

  const asst = appendMessage(ctx, input.conversationId, 'assistant', finalText, {
    ...(proposalId ? { proposalId } : {}),
  });
  sse.send('done', { messageId: asst.id });
}
