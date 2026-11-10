/**
 * [DefectFix-DG5G6] G5-2 · 提案两阶段 parse 幂等。
 * createProposal 入库 OpsSchema.parse → 存规范化 ops；applyProposal 读出后
 * 交 applyOps 再 parseOps。钉「对同一 ops 幂等」：
 * parse(serialize(parse(ops))) === parse(ops)，且重放落库的 change.ops
 * 与提案行 ops 逐字节一致——strict 化不改变已规范化提案的重放结果。
 * （sol-D 报告 D1-e：同版本幂等，不是永久兼容承诺。）
 */

import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { OpsSchema, type Op } from '@serai-agenda/shared';
import {
  applyProposal,
  createProposal,
  getProposalRow,
} from '../../src/agent/proposals.js';
import { appendMessage, ensureConversation } from '../../src/agent/runner.js';
import { applyOps } from '../../src/domain/apply.js';
import { AppError } from '../../src/errors.js';
import type { AuthInfo } from '../../src/http/guards.js';
import { makeCtx, meta, USER_ID } from '../util.js';

const AUTH: AuthInfo = {
  userId: USER_ID,
  role: 'owner',
  sessionId: 'sess-prop',
  kind: 'bearer',
  client: 'dsh',
  username: 'testuser',
  expiresAt: Date.UTC(2027, 0, 1),
};

function setup() {
  const t = makeCtx();
  ensureConversation(t.db, 'c-1', t.clock.now());
  const m = appendMessage(t.ctx, 'c-1', 'user', 'hi', {});
  return { ...t, messageId: m.id };
}

const ID = '3f2a1b6c-0d4e-5f60-91a2-b3c4d5e6f708';
const MOVIE_OPS: unknown[] = [
  {
    op: 'movie.add',
    id: ID,
    year: 2026,
    title: '天才游戏',
    released: '2026',
    rate: 3,
    note: '备注',
  },
];

describe('dG5 · 提案两阶段 parse 幂等（strict 化不改重放）', () => {
  it('阶段幂等：已入库提案的 ops 再 parse 一次结果不变（规范化是不动点）', () => {
    const { ctx, db, messageId } = setup();
    const p = createProposal(ctx, {
      conversationId: 'c-1',
      messageId,
      ops: MOVIE_OPS,
      summary: '加电影',
    });
    const row = getProposalRow(db, p.id)!;
    const stored = JSON.parse(row.ops) as Op[];
    // 第二次 parse（applyProposal→applyOps 内部走的就是这个）与第一次逐字段相等
    expect(OpsSchema.parse(stored)).toEqual(stored);
    expect(JSON.stringify(OpsSchema.parse(stored))).toBe(row.ops);
    // 合法字段（released）在两阶段中都不丢失
    expect(stored[0]).toMatchObject({ released: '2026', rate: 3, note: '备注' });
  });

  it('重放一致：applyProposal 落库的 change.ops 与提案行 ops 完全相同', () => {
    const { ctx, db, messageId } = setup();
    const p = createProposal(ctx, {
      conversationId: 'c-1',
      messageId,
      ops: MOVIE_OPS,
      summary: '加电影',
    });
    const propOps = getProposalRow(db, p.id)!.ops;
    const r = applyProposal(ctx, p.id, AUTH);
    expect(r.changeId).not.toBeNull();
    const change = db
      .prepare('SELECT ops, source, proposal_id FROM changes WHERE id = ?')
      .get(r.changeId!) as { ops: string; source: string; proposal_id: string };
    expect(change.ops).toBe(propOps); // 第二遍 parse 是恒等
    expect(change.source).toBe('web-agent');
    expect(change.proposal_id).toBe(p.id);
    expect(getProposalRow(db, p.id)!.status).toBe('applied');
    const movie = db.prepare('SELECT released, rate FROM movies WHERE id = ?').get(ID) as {
      released: string;
      rate: number;
    };
    expect(movie).toEqual({ released: '2026', rate: 3 });
  });

  it('noop 提案重放：changeId null、提案置 applied（两阶段语义在 strict 下不变）', () => {
    const { ctx, db, messageId } = setup();
    applyOps(ctx, MOVIE_OPS, meta()); // 先写同样的行
    const p = createProposal(ctx, {
      conversationId: 'c-1',
      messageId,
      ops: [
        {
          op: 'movie.patch',
          id: ID,
          title: '天才游戏',
          released: '2026',
          rate: 3,
          note: '备注',
        },
      ],
      summary: '无变化',
    });
    const r = applyProposal(ctx, p.id, AUTH);
    expect(r.changeId).toBeNull();
    expect(getProposalRow(db, p.id)!.status).toBe('applied');
  });

  it('指纹门不变：基线数据被后续写入改动 → ProposalStale，提案 ops 不落库', () => {
    const { ctx, db, clock, messageId } = setup();
    applyOps(ctx, [{ op: 'movie.add', id: ID, year: 2026, title: '原名' }], meta());
    const p = createProposal(ctx, {
      conversationId: 'c-1',
      messageId,
      ops: [{ op: 'movie.patch', id: ID, title: '提案改的名' }],
      summary: '改标题',
    });
    clock.advance(1_000);
    applyOps(ctx, [{ op: 'movie.patch', id: ID, title: '并发改的名' }], meta());
    let err: unknown;
    try {
      applyProposal(ctx, p.id, AUTH);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('ProposalStale');
    expect(getProposalRow(db, p.id)!.status).toBe('stale');
    // 提案 ops 未被执行：现值仍是并发写入方
    const movie = db.prepare('SELECT title FROM movies WHERE id = ?').get(ID) as {
      title: string;
    };
    expect(movie.title).toBe('并发改的名');
  });

  it('入库即校验：类型非法的 ops 建提案直接抛 ZodError，零提案行', () => {
    const { ctx, db, messageId } = setup();
    expect(() =>
      createProposal(ctx, {
        conversationId: 'c-1',
        messageId,
        ops: [{ op: 'movie.add', year: 2026, rate: 99 }], // rate 越界 = 两语义下都拒
        summary: '坏提案',
      }),
    ).toThrow();
    expect(db.prepare('SELECT COUNT(*) AS n FROM proposals').get()).toEqual({ n: 0 });
  });

  it('入库拒绝未知键：strict 下拼错字段（release）建提案即抛，零提案行', () => {
    // sol-D G5 验收面：提案入库拒绝未知键——历史非 strict 会 strip 后谎报成功，
    // strict 化后必须在 createProposal 的 OpsSchema.parse 处直接拒绝
    const { ctx, db, messageId } = setup();
    let err: unknown;
    try {
      createProposal(ctx, {
        conversationId: 'c-1',
        messageId,
        ops: [{ op: 'movie.add', year: 2026, title: '天才游戏', release: '2026' }],
        summary: '拼错字段',
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ZodError);
    const issues = (err as ZodError).issues;
    expect(issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
    expect(JSON.stringify(issues)).toContain('release');
    expect(db.prepare('SELECT COUNT(*) AS n FROM proposals').get()).toEqual({ n: 0 });
  });
});
