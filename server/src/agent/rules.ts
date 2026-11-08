/**
 * 规则后备回合（docs/07 §6）：无 LLM 配置时用 shared/rule-agent 的纯函数
 * ruleAgent 产出回复与 ops，ops 走 createProposal（同样不直接写库，D9）。
 * RuleReader 由本库数据实现：slotsOf 直读 slots；find 复刻 prototype
 * findEntry（指定日只扫那天，否则扫今天-3…今天+17，LCS ≥ 2 取最优）。
 */

import {
  FUZZY_MIN_LCS,
  addDays,
  longestCommonSubstring,
  ruleAgent,
  todayYmd,
  type RuleReader,
} from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { AppError } from '../errors.js';
import { getDayView } from '../query/day.js';
import { appendMessage, type RunTurnInput } from './runner.js';
import { createProposal, getProposalRow, toView } from './proposals.js';
import type { SseStream } from '../http/sse.js';

export function makeRuleReader(ctx: AppCtx, today: string): RuleReader {
  const slotsOf = (date: string): Record<number, string> => {
    const view = getDayView(ctx.db, date);
    const out: Record<number, string> = {};
    for (const [h, v] of Object.entries(view.slots))
      if (v && v.trim() !== '') out[Number(h)] = v;
    return out;
  };
  return {
    slotsOf,
    find(keyword, date) {
      const keys: string[] = [];
      if (date) keys.push(date);
      else
        for (let i = -3; i <= 17; i++) {
          const k = addDays(today, i);
          if (k) keys.push(k);
        }
      let best: { date: string; hour: number; text: string; s: number } | null = null;
      for (const k of keys)
        for (const [h, v] of Object.entries(slotsOf(k))) {
          const s = longestCommonSubstring(keyword, v);
          if (s >= FUZZY_MIN_LCS && (!best || s > best.s))
            best = { date: k, hour: Number(h), text: v, s };
        }
      return best ? { date: best.date, hour: best.hour, text: best.text } : null;
    },
  };
}

export async function runRulesTurn(
  ctx: AppCtx,
  input: RunTurnInput,
  sse: SseStream,
): Promise<void> {
  const today = todayYmd(ctx.clock.now(), ctx.config.tzName);
  const result = ruleAgent(input.text, {
    today,
    viewDate: input.view.name === 'day' ? input.view.date : undefined,
    read: makeRuleReader(ctx, today),
  });

  const asst = appendMessage(ctx, input.conversationId, 'assistant', result.reply, {});
  let proposalView: ReturnType<typeof toView> | null = null;
  let proposalError: AppError | null = null;
  if (result.ops?.length) {
    try {
      proposalView = createProposal(ctx, {
        conversationId: input.conversationId,
        messageId: asst.id,
        ops: result.ops,
        summary: result.reply.split('\n')[0]!.slice(0, 80),
      });
    } catch (e) {
      if (e instanceof AppError) proposalError = e;
      else throw e;
    }
  }
  if (proposalView)
    updateAssistantProposalMeta(ctx, asst.id, proposalView.id);

  sse.send('delta', { text: result.reply });
  if (proposalView) {
    const row = getProposalRow(ctx.db, proposalView.id);
    sse.send('proposal', row ? toView(row) : proposalView);
  }
  if (proposalError)
    sse.send('error', { code: proposalError.code, message: proposalError.message });
  sse.send('done', { messageId: asst.id });
}

function updateAssistantProposalMeta(ctx: AppCtx, messageId: string, proposalId: string): void {
  ctx.db
    .prepare('UPDATE agent_messages SET meta = ? WHERE id = ?')
    .run(JSON.stringify({ proposalId }), messageId);
}
