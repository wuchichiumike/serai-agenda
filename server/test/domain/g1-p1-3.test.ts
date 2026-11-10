/**
 * G1 / P1-3（sol-A 审计 Y5）：coalesce 合并命中时接口返回 summary 为
 * 合并前局部摘要（summarize 生成），持久化的是 coalesceSummary（字段级
 * 「编辑 …」）：同一 change 的即时返回与活动列表文案不一致。
 * 修复语义：命中分支只确定一次最终 summary，UPDATE 与返回共用。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { listChanges } from '../../src/domain/undo.js';
import { COALESCE_WINDOW_MS } from '@serai-agenda/shared';
import { makeCtx, meta, USER_ID } from '../util.js';

const D = '2026-11-09';
const CK = `days:${D}#summary`;

function webMeta(over: Partial<ReturnType<typeof meta>> = {}) {
  return meta({ source: 'web', ...over });
}

describe('P1-3 coalesce 返回与持久化 summary 一致', () => {
  it('合并命中：返回 summary = 落库 summary = 列表 summary（字段级文案）', () => {
    const t = makeCtx();
    const c1 = applyOps(
      t.ctx,
      [{ op: 'day.patch', date: D, summary: '写论文' }],
      webMeta({ coalesceKey: CK }),
    );
    expect(c1.noop).toBe(false);

    const c2 = applyOps(
      t.ctx,
      [{ op: 'day.patch', date: D, summary: '写论文 Section 2' }],
      webMeta({ coalesceKey: CK }),
    );
    expect(c2.changeId).toBe(c1.changeId); // 命中合并
    // 即时返回与持久化必须一致（缺陷：返回 '写论文 Section 2' 类局部摘要，
    // 落库 '编辑 11/9 今日小结'）
    expect(c2.summary).toMatch(/^编辑 /);
    const row = t.db
      .prepare('SELECT summary FROM changes WHERE id = ?')
      .get(c1.changeId!) as { summary: string };
    expect(c2.summary).toBe(row.summary);
    const brief = listChanges(t.db, t.clock, { limit: 10 }).find(
      (c) => c.id === c1.changeId,
    );
    expect(brief?.summary).toBe(c2.summary);
  });

  it('连续合并：第三次追加仍返回与落库一致的 summary', () => {
    const t = makeCtx();
    const c1 = applyOps(
      t.ctx,
      [{ op: 'day.patch', date: D, summary: 'a' }],
      webMeta({ coalesceKey: CK }),
    );
    t.clock.advance(1000);
    const c2 = applyOps(
      t.ctx,
      [{ op: 'day.patch', date: D, summary: 'ab' }],
      webMeta({ coalesceKey: CK }),
    );
    expect(c2.changeId).toBe(c1.changeId);
    expect(c2.summary).toMatch(/^编辑 /);
    t.clock.advance(1000);
    const c3 = applyOps(
      t.ctx,
      [{ op: 'day.patch', date: D, summary: 'abc' }],
      webMeta({ coalesceKey: CK }),
    );
    expect(c3.changeId).toBe(c1.changeId);
    const row = t.db
      .prepare('SELECT summary, ops FROM changes WHERE id = ?')
      .get(c1.changeId!) as { summary: string; ops: string };
    expect(c3.summary).toBe(row.summary);
    expect((JSON.parse(row.ops) as unknown[]).length).toBe(3); // 连续合并净变化
    // 窗口内合并的净效果：最终值 = 最后一次写入
    const day = t.db.prepare('SELECT summary FROM days WHERE date = ?').get(D) as {
      summary: string;
    };
    expect(day.summary).toBe('abc');
  });

  it('窗口边界：超时后新起 change，返回其自身 summary 且与落库一致', () => {
    const t = makeCtx();
    const c1 = applyOps(
      t.ctx,
      [{ op: 'day.patch', date: D, summary: 'a' }],
      webMeta({ coalesceKey: CK }),
    );
    t.clock.advance(COALESCE_WINDOW_MS + 1);
    const c2 = applyOps(
      t.ctx,
      [{ op: 'day.patch', date: D, summary: 'b' }],
      webMeta({ coalesceKey: CK }),
    );
    expect(c2.changeId).not.toBe(c1.changeId);
    const row = t.db
      .prepare('SELECT summary FROM changes WHERE id = ?')
      .get(c2.changeId!) as { summary: string };
    expect(c2.summary).toBe(row.summary);
  });

  it('非合并路径不受影响：显式 summary 原样返回并落库', () => {
    const t = makeCtx();
    const c1 = applyOps(t.ctx, [{ op: 'slot.set', date: D, hour: 9, text: 'x' }], webMeta({
      summary: '用户显式摘要',
    }));
    const row = t.db
      .prepare('SELECT summary FROM changes WHERE id = ?')
      .get(c1.changeId!) as { summary: string };
    expect(c1.summary).toBe('用户显式摘要');
    expect(row.summary).toBe('用户显式摘要');
    void USER_ID;
  });
});
