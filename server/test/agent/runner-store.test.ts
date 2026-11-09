/**
 * 消息存储与上下文还原（docs/07 §4.3、§7）：seq 连续、200 条裁剪、
 * tool/assistant(toolCalls) 按原样还原、GET 只返回 user+assistant。
 */

import { describe, expect, it } from 'vitest';
import { makeCtx } from '../util.js';
import {
  MAX_MESSAGES,
  appendMessage,
  conversationExists,
  ensureConversation,
  listChatMessages,
  loadLlmHistory,
} from '../../src/agent/runner.js';
import { buildSystemPrompt } from '../../src/agent/prompt.js';

const CONV = '11111111-1111-4111-8111-111111111111';

describe('消息存储', () => {
  it('ensureConversation 幂等；appendMessage seq 连续', () => {
    const { ctx } = makeCtx();
    ensureConversation(ctx.db, CONV, ctx.clock.now());
    ensureConversation(ctx.db, CONV, ctx.clock.now());
    expect(conversationExists(ctx.db, CONV)).toBe(true);
    const a = appendMessage(ctx, CONV, 'user', '一', {});
    const b = appendMessage(ctx, CONV, 'assistant', '二', { proposalId: 'p' });
    expect([a.seq, b.seq]).toEqual([1, 2]);
  });

  it('超过 200 条只保留最近 200 条（07 §7）', () => {
    const { ctx, db } = makeCtx();
    ensureConversation(ctx.db, CONV, ctx.clock.now());
    let last = 0;
    for (let i = 0; i < MAX_MESSAGES + 5; i++) last = appendMessage(ctx, CONV, 'user', `m${i}`, {}).seq;
    const rows = db
      .prepare('SELECT MIN(seq) AS lo, MAX(seq) AS hi, COUNT(*) AS c FROM agent_messages WHERE conversation_id = ?')
      .get(CONV) as { lo: number; hi: number; c: number };
    expect(last).toBe(MAX_MESSAGES + 5);
    expect(rows.c).toBe(MAX_MESSAGES);
    expect(rows.lo).toBe(6);
    expect(rows.hi).toBe(MAX_MESSAGES + 5);
  });

  it('loadLlmHistory 按原样还原 user/assistant(toolCalls)/tool', () => {
    const { ctx } = makeCtx();
    ensureConversation(ctx.db, CONV, ctx.clock.now());
    appendMessage(ctx, CONV, 'user', '你好', { viewContext: { name: 'day', date: '2026-11-09' } });
    appendMessage(ctx, CONV, 'assistant', '查一下', {
      toolCalls: [{ id: 'c1', type: 'function', function: { name: 'get_days', arguments: '{}' } }],
    });
    appendMessage(ctx, CONV, 'tool', '{"ok":true}', { toolCallId: 'c1' });
    const cur = appendMessage(ctx, CONV, 'assistant', '结果如下', {});
    const msgs = loadLlmHistory(ctx.db, CONV, cur.seq, 20);
    expect(msgs).toEqual([
      { role: 'user', content: '你好' },
      {
        role: 'assistant',
        content: '查一下',
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_days', arguments: '{}' } }],
      },
      { role: 'tool', content: '{"ok":true}', tool_call_id: 'c1' },
    ]);
  });

  it('listChatMessages 不含 tool 消息；带 meta 视图字段', () => {
    const { ctx } = makeCtx();
    ensureConversation(ctx.db, CONV, ctx.clock.now());
    const u = appendMessage(ctx, CONV, 'user', 'q', { viewContext: { name: 'day', date: '2026-11-09' } });
    appendMessage(ctx, CONV, 'tool', '{}', { toolCallId: 'x' });
    appendMessage(ctx, CONV, 'assistant', 'a', { proposalId: 'pp' });
    const list = listChatMessages(ctx.db, CONV);
    expect(list.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(list[0]!.meta.viewContext).toEqual({ name: 'day', date: '2026-11-09' });
    expect(list[1]!.meta.proposalId).toBe('pp');
    expect(list[0]!.id).toBe(u.id);
  });
});

describe('buildSystemPrompt', () => {
  it('包含 today/周名/时区/视图与关键规则，1200 字以内', () => {
    const p = buildSystemPrompt({
      today: '2026-11-09',
      tz: 'Asia/Shanghai',
      view: { name: 'day', date: '2026-11-10' },
      persona: { name: '', notes: '' },
    });
    expect(p).toContain('2026-11-09');
    expect(p).toContain('周一'); // 2026-11-09 是周一
    expect(p).toContain('Asia/Shanghai');
    expect(p).toContain('2026-11-10');
    expect(p).toContain('propose_changes');
    expect(p.length).toBeLessThan(1200);
  });
});
