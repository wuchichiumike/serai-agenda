/**
 * G1 / P0-2（sol-A 审计 Y2）：无效写键未从 before 剔除。
 * after_fp 只含变化键，undo 冲突检查遍历 after_fp、恢复遍历全部 before 键：
 * change1 含空槽 slot.clear（无 diff）→ change2 在该槽写入 →
 * 撤销 change1 时该键不参与冲突检查，按 before=null 被 DELETE，静默丢 change2 数据。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { undoChange } from '../../src/domain/undo.js';
import { getDayView } from '../../src/query/day.js';
import { makeCtx, meta, USER_ID } from '../util.js';

const D = '2026-11-09';

describe('P0-2 无效写键的快照剔除与撤销兼容', () => {
  it('新记录：批内混合有效写+空槽 clear，撤销不触碰无效写键', () => {
    const t = makeCtx();
    // change1：slot 10 有效写入 + slot 11 空槽 clear（无效写，无 diff）
    const c1 = applyOps(
      t.ctx,
      [
        { op: 'slot.set', date: D, hour: 10, text: 'A' },
        { op: 'slot.clear', date: D, hour: 11 },
      ],
      meta(),
    );
    expect(c1.noop).toBe(false);
    // change2 写入 slot 11
    applyOps(t.ctx, [{ op: 'slot.set', date: D, hour: 11, text: 'B' }], meta());

    // 撤销 change1：slot 10 回 null；slot 11 是 change2 的数据，必须保留
    undoChange(t.ctx, c1.changeId!, { userId: USER_ID, role: 'owner' });
    const day = getDayView(t.db, D);
    expect(day.slots['10']).toBeUndefined();
    expect(day.slots['11']).toBe('B'); // 缺陷：被按 before=null 删掉
  });

  it('新记录：无效写键不进持久化 before（快照只含有效变化键）', () => {
    const t = makeCtx();
    const c1 = applyOps(
      t.ctx,
      [
        { op: 'slot.set', date: D, hour: 10, text: 'A' },
        { op: 'slot.clear', date: D, hour: 11 },
      ],
      meta(),
    );
    const row = t.db
      .prepare('SELECT before, after_fp FROM changes WHERE id = ?')
      .get(c1.changeId!) as { before: string; after_fp: string };
    const before = JSON.parse(row.before) as Record<string, unknown>;
    const afterFp = JSON.parse(row.after_fp) as Record<string, unknown>;
    expect(Object.keys(before).sort()).toEqual(Object.keys(afterFp).sort());
    expect(before[`slots:${D}/11`]).toBeUndefined();
    expect(before[`slots:${D}/10`]).toBeNull();
  });

  it('纯无效写批次：noop=true 不落 change 记录', () => {
    const t = makeCtx();
    const r = applyOps(t.ctx, [{ op: 'slot.clear', date: D, hour: 12 }], meta());
    expect(r.noop).toBe(true);
    expect(r.changeId).toBeNull();
    const n = t.db.prepare('SELECT COUNT(*) AS n FROM changes').get() as { n: number };
    expect(n.n).toBe(0);
  });

  it('旧记录兼容：before 含未变化键（缺陷格式）时撤销必须报 UndoConflict 而非静默删', () => {
    const t = makeCtx();
    // 手工构造一条「旧格式」change：before 含 slots:11（无效写 null），after_fp 不含它
    const c1 = applyOps(t.ctx, [{ op: 'slot.set', date: D, hour: 10, text: 'A' }], meta());
    const legacyKey = `slots:${D}/11`;
    const row = t.db
      .prepare('SELECT before, after_fp FROM changes WHERE id = ?')
      .get(c1.changeId!) as { before: string; after_fp: string };
    const before = JSON.parse(row.before) as Record<string, unknown>;
    before[legacyKey] = null; // 模拟修复前持久化的无效写键
    t.db
      .prepare('UPDATE changes SET before = ? WHERE id = ?')
      .run(JSON.stringify(before), c1.changeId!);
    void row;

    // change2 写入 slot 11
    applyOps(t.ctx, [{ op: 'slot.set', date: D, hour: 11, text: 'B' }], meta());

    // 撤销旧格式 change1：slot 11 当前值 ≠ 其 before(null) → 冲突，不得静默删
    expect(() =>
      undoChange(t.ctx, c1.changeId!, { userId: USER_ID, role: 'owner' }),
    ).toThrowError(expect.objectContaining({ code: 'UndoConflict' }));
    expect(getDayView(t.db, D).slots['11']).toBe('B');
  });
});
