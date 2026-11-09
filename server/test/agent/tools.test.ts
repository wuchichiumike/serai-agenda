/**
 * tools.ts 单测（docs/07 §2）：读工具执行、参数非法返回 error JSON 不抛错、
 * 结果 >8000 截断、propose_changes 每轮一次、preview 失败不创建提案。
 */

import { describe, expect, it } from 'vitest';
import { makeCtx, meta, TODAY } from '../util.js';
import { runTool, toolSpecs, type TurnState } from '../../src/agent/tools.js';
import { getPersona } from '../../src/agent/persona.js';
import { applyOps } from '../../src/domain/apply.js';
import { getProposalRow } from '../../src/agent/proposals.js';
import { appendMessage, ensureConversation } from '../../src/agent/runner.js';

function turn(over: Partial<TurnState> = {}): TurnState {
  return {
    conversationId: 'c-1',
    messageId: 'm-1',
    proposalCount: 0,
    ...over,
  };
}

/** 建好会话与首条消息（proposals 有 FK 约束），返回匹配的 TurnState */
function setupTurn(ctx: ReturnType<typeof makeCtx>['ctx']): TurnState {
  ensureConversation(ctx.db, 'c-1', ctx.clock.now());
  const m = appendMessage(ctx, 'c-1', 'user', 'hi', {});
  return turn({ messageId: m.id });
}

async function tool(ctx: ReturnType<typeof makeCtx>['ctx'], name: string, args: unknown, t = turn()) {
  return runTool(ctx, name, JSON.stringify(args), t);
}

describe('toolSpecs', () => {
  it('10 个工具，propose_changes 的 ops 由 zod toJSONSchema 生成', () => {
    const specs = toolSpecs();
    expect(specs.map((s) => s.function.name).sort()).toEqual(
      [
        'find_entries',
        'free_slots',
        'get_day_detail',
        'get_days',
        'get_month',
        'get_project',
        'get_year',
        'list_projects',
        'propose_changes',
        'update_persona',
      ].sort(),
    );
    const pc = specs.find((s) => s.function.name === 'propose_changes')!;
    const props = pc.function.parameters.properties as Record<string, unknown>;
    expect(props['ops']).toBeDefined();
    expect(JSON.stringify(props['ops'])).toContain('slot.set');
  });
});

describe('runTool 读工具', () => {
  it('get_days ≤14 天；超限返回 issues 不抛错', async () => {
    const { ctx } = makeCtx();
    const ok = await tool(ctx, 'get_days', { from: TODAY, to: '2026-11-15' });
    expect(JSON.parse(ok.content)).toHaveLength(7);
    const bad = await tool(ctx, 'get_days', { from: TODAY, to: '2026-12-31' });
    const parsed = JSON.parse(bad.content) as { error: string; issues: unknown[] };
    expect(parsed.error).toBe('参数校验失败');
    expect(parsed.issues.length).toBeGreaterThan(0);
  });

  it('get_day_detail 返回槽位', async () => {
    const { ctx } = makeCtx();
    applyOps(
      ctx,
      [{ op: 'slot.set', date: TODAY, hour: 9, text: '组会' }],
      meta(),
    );
    const r = await tool(ctx, 'get_day_detail', { date: TODAY });
    const view = JSON.parse(r.content) as { slots: Record<string, string> };
    expect(view.slots['9']).toBe('组会');
  });

  // [Project-v4] create 恢复预插 3 组 × 3 条：get_project 输出组存在、每组 3 条空 text 行
  it('get_project：新建项目输出 3 组、每组 items 为 3 条空行', async () => {
    const { ctx } = makeCtx();
    const r = applyOps(ctx, [{ op: 'project.create', title: '新项目' }], meta());
    const pid = Object.values(r.created)[0]!;
    const out = await tool(ctx, 'get_project', { id: pid });
    const view = JSON.parse(out.content) as {
      groups: { grp: number; title: string; items: { text: string; done: boolean }[] }[];
    };
    expect(view.groups.map((g) => g.grp)).toEqual([0, 1, 2]);
    expect(view.groups.every((g) => g.items.length === 3)).toBe(true);
    expect(view.groups.every((g) => g.items.every((i) => i.text === '' && i.done === false))).toBe(true);
  });

  it('find_entries 走 search 前 10 条', async () => {    const { ctx } = makeCtx();
    const ops = Array.from({ length: 12 }, (_, i) => ({
      op: 'slot.set' as const,
      date: TODAY,
      hour: 5 + (i % 20),
      text: `体检安排${i}`,
    }));
    applyOps(ctx, ops, meta());
    const r = await tool(ctx, 'find_entries', { query: '体检' });
    const hits = JSON.parse(r.content) as unknown[];
    expect(Array.isArray(hits)).toBe(true);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(10);
  });

  it('free_slots 返回无 slot 的整点，默认 8–22', async () => {
    const { ctx } = makeCtx();
    applyOps(
      ctx,
      [
        { op: 'slot.set', date: TODAY, hour: 9, text: 'a' },
        { op: 'slot.set', date: TODAY, hour: 10, text: '   ' },
      ],
      meta(),
    );
    const r = await tool(ctx, 'free_slots', { date: TODAY });
    const out = JSON.parse(r.content) as { free: number[] };
    expect(out.free).toContain(8);
    expect(out.free).not.toContain(9);
    expect(out.free).toContain(10); // 全空格子按空处理
    expect(out.free[0]).toBe(8);
    expect(out.free[out.free.length - 1]).toBe(22);
  });

  it('结果超过 8000 字符时截断并附 truncated:true', async () => {
    const { ctx } = makeCtx();
    const long = 'x'.repeat(190);
    const ops = [];
    for (let d = 0; d < 14; d++)
      for (let h = 5; h <= 9; h++)
        ops.push({
          op: 'slot.set' as const,
          date: `2026-11-${String(9 + d).padStart(2, '0')}`,
          hour: h,
          text: long,
        });
    applyOps(ctx, ops, meta());
    const r = await tool(ctx, 'get_days', { from: TODAY, to: '2026-11-22' });
    const parsed = JSON.parse(r.content) as { truncated: boolean };
    expect(parsed.truncated).toBe(true);
    expect(r.content.length).toBeLessThan(9000);
  });

  it('未知工具返回 error JSON', async () => {
    const { ctx } = makeCtx();
    const r = await tool(ctx, 'hack_the_planet', {});
    expect((JSON.parse(r.content) as { error: string }).error).toContain('未知工具');
  });

  it('args 不是 JSON 时返回 error JSON', async () => {
    const { ctx } = makeCtx();
    const r = await runTool(ctx, 'get_days', 'not json', turn());
    expect((JSON.parse(r.content) as { error: string }).error).toContain('不是合法 JSON');
  });
});

describe('runTool propose_changes', () => {
  it('生成提案：pending、preview、base_fp 入库', async () => {
    const { ctx, db } = makeCtx();
    const t = setupTurn(ctx);
    const r = await tool(ctx, 'propose_changes', {
      summary: '明天加个会',
      ops: [{ op: 'slot.set', date: '2026-11-10', hour: 15, text: '和导师开会' }],
    }, t);
    const out = JSON.parse(r.content) as { proposalId: string; items: number };
    expect(r.proposal?.status).toBe('pending');
    expect(out.items).toBe(1);
    const row = getProposalRow(db, out.proposalId)!;
    const fp = JSON.parse(row.base_fp) as Record<string, string>;
    expect(Object.keys(fp).some((k) => k.startsWith('slots:'))).toBe(true);
    expect(row.summary).toBe('明天加个会');
  });

  it('同一轮第二次调用返回“本轮已生成提案”', async () => {
    const { ctx, db } = makeCtx();
    const t = setupTurn(ctx);
    await tool(ctx, 'propose_changes', {
      summary: '一',
      ops: [{ op: 'slot.set', date: TODAY, hour: 9, text: 'a' }],
    }, t);
    const r2 = await tool(ctx, 'propose_changes', {
      summary: '二',
      ops: [{ op: 'slot.set', date: TODAY, hour: 10, text: 'b' }],
    }, t);
    expect((JSON.parse(r2.content) as { error: string }).error).toBe(
      '本轮已生成提案，请等待用户确认',
    );
    const n = (db.prepare('SELECT COUNT(*) AS c FROM proposals').get() as { c: number }).c;
    expect(n).toBe(1);
  });

  it('preview 抛 Op 错误（slot.move 源不存在）时不创建提案', async () => {
    const { ctx, db } = makeCtx();
    const t = setupTurn(ctx);
    const r = await tool(ctx, 'propose_changes', {
      summary: '移动不存在的事',
      ops: [
        { op: 'slot.move', date: TODAY, hour: 9, toDate: TODAY, toHour: 10 },
      ],
    }, t);
    const out = JSON.parse(r.content) as { error: string; code?: string };
    expect(out.error).toBeTruthy();
    expect(r.proposal).toBeUndefined();
    const n = (db.prepare('SELECT COUNT(*) AS c FROM proposals').get() as { c: number }).c;
    expect(n).toBe(0);
  });

  it('ops 结构非法时返回 issues', async () => {
    const { ctx } = makeCtx();
    const t = setupTurn(ctx);
    const r = await tool(ctx, 'propose_changes', {
      summary: '坏 ops',
      ops: [{ op: 'slot.set', date: '2026-02-30', hour: 9, text: 'x' }],
    }, t);
    const out = JSON.parse(r.content) as { error: string; issues: unknown[] };
    expect(out.error).toBe('参数校验失败');
    expect(out.issues.length).toBeGreaterThan(0);
  });
});

describe('runTool update_persona', () => {
  it('空 patch 拒绝（无 name/notes）', async () => {
    const { ctx } = makeCtx();
    const r = await tool(ctx, 'update_persona', { reason: '随手' });
    const out = JSON.parse(r.content) as { error: string; issues: unknown[] };
    expect(out.error).toBe('参数校验失败');
    expect(out.issues.length).toBeGreaterThan(0);
    expect(getPersona(ctx.db)).toEqual({ name: '', notes: '' });
  });

  it('超长拒绝：name>40 / notes>2000', async () => {
    const { ctx } = makeCtx();
    const badName = await tool(ctx, 'update_persona', { name: '字'.repeat(41) });
    expect((JSON.parse(badName.content) as { error: string }).error).toBe('参数校验失败');
    const badNotes = await tool(ctx, 'update_persona', { notes: '字'.repeat(2001) });
    expect((JSON.parse(badNotes.content) as { error: string }).error).toBe('参数校验失败');
    expect(getPersona(ctx.db)).toEqual({ name: '', notes: '' });
  });

  it('写入生效并返回 {ok,name,notes}；空串清空回落默认', async () => {
    const { ctx, db } = makeCtx();
    const r = await tool(ctx, 'update_persona', {
      name: '小爱',
      notes: '说话温柔点；称呼用户为老板',
      reason: '用户要求',
    });
    expect(JSON.parse(r.content)).toEqual({
      ok: true,
      name: '小爱',
      notes: '说话温柔点；称呼用户为老板',
    });
    expect(getPersona(db)).toEqual({ name: '小爱', notes: '说话温柔点；称呼用户为老板' });
    const clear = await tool(ctx, 'update_persona', { name: '' });
    expect(JSON.parse(clear.content)).toEqual({
      ok: true,
      name: '',
      notes: '说话温柔点；称呼用户为老板',
    });
    expect(getPersona(db).name).toBe('');
  });
});
