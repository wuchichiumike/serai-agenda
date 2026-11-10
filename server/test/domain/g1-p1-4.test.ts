/**
 * G1 / P1-4（sol-A 审计 Y6）：GET /api/changes/:id 的 preview 在当前数据上重放生成。
 * 缺陷 1：preview 的 before 读到提交后的现值（历史详情不可复现，docs/03 §7 要求旧值）。
 * 缺陷 2：重放遇 id 已存在的 add 类 Op 即 apply 抛错 break，preview 截断残缺。
 * 修复语义（无迁移）：在只读模拟事务里先把 changes.before 快照播种回库，
 * 再顺序 preview+apply —— 读到的即写前状态；无法还原时显式 previewUnavailable。
 */

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { getChange, undoChange } from '../../src/domain/undo.js';
import { makeCtx, meta, USER_ID, T0 } from '../util.js';

const D = '2026-11-09';

describe('P1-4 历史 preview 基于快照构造，不读现值', () => {
  it('preview.before = 写前旧值（后续修改不得污染历史详情）', () => {
    const t = makeCtx();
    applyOps(t.ctx, [{ op: 'slot.set', date: D, hour: 10, text: '初稿' }], meta());
    const c2 = applyOps(
      t.ctx,
      [{ op: 'slot.set', date: D, hour: 10, text: '二稿' }],
      meta(),
    );
    // 提交后该键现值 = '二稿'；历史详情的 before 必须是写前 '初稿'
    const detail = getChange(t.db, t.clock, c2.changeId!);
    expect(detail).not.toBeNull();
    expect(detail!.preview[0]?.before).toBe('初稿');
    expect(detail!.preview[0]?.after).toBe('二稿');
  });

  it('同批含 id 已存在的 project.create：preview 不整批截断', () => {
    const t = makeCtx();
    const pid = randomUUID();
    applyOps(t.ctx, [{ op: 'project.create', id: pid, title: '旧项目' }], meta());
    applyOps(t.ctx, [{ op: 'project.hardDelete', id: pid }], meta());
    // 记录时点合法（行已物理删）；历史重放时该行已存在——
    // 快照播种后写前状态为 null，重放必须完整
    const c3 = applyOps(
      t.ctx,
      [
        { op: 'project.create', id: pid, title: '重建' },
        { op: 'slot.set', date: D, hour: 12, text: '尾行' },
      ],
      meta(),
    );
    const detail = getChange(t.db, t.clock, c3.changeId!);
    expect(detail!.preview).toHaveLength(2); // 缺陷：只到第 1 个（create 重放抛 Conflict break）
    expect(detail!.previewUnavailable).toBeUndefined();
  });

  it('撤销记录：ops=[] preview=[] 稳定降级，无 unavailable 标记', () => {
    const t = makeCtx();
    const c1 = applyOps(t.ctx, [{ op: 'slot.set', date: D, hour: 9, text: 'x' }], meta());
    const u = undoChange(t.ctx, c1.changeId!, { userId: USER_ID, role: 'owner' });
    const detail = getChange(t.db, t.clock, u.changeId);
    expect(detail!.ops).toEqual([]);
    expect(detail!.preview).toEqual([]);
    expect(detail!.previewUnavailable).toBeUndefined();
  });

  it('快照损坏无法还原：previewUnavailable=true，不伪造历史值', () => {
    const t = makeCtx();
    const c1 = applyOps(t.ctx, [{ op: 'slot.set', date: D, hour: 9, text: 'x' }], meta());
    t.db
      .prepare('UPDATE changes SET before = ? WHERE id = ?')
      .run('{broken json', c1.changeId!);
    const detail = getChange(t.db, t.clock, c1.changeId!);
    expect(detail!.previewUnavailable).toBe(true);
    expect(detail!.preview).toEqual([]);
  });

  it('详情查询保持只读：getChange 前后业务数据不变', () => {
    const t = makeCtx();
    const c1 = applyOps(
      t.ctx,
      [
        { op: 'slot.set', date: D, hour: 9, text: 'a' },
        { op: 'day.patch', date: D, mood: 3 },
      ],
      meta(),
    );
    const before = t.db.prepare('SELECT * FROM slots ORDER BY hour').all();
    const beforeDay = t.db.prepare('SELECT * FROM days').all();
    getChange(t.db, t.clock, c1.changeId!);
    getChange(t.db, t.clock, c1.changeId!);
    expect(t.db.prepare('SELECT * FROM slots ORDER BY hour').all()).toEqual(before);
    expect(t.db.prepare('SELECT * FROM days').all()).toEqual(beforeDay);
    void T0;
  });

  it('同批双 item.add（P0-1 场景）历史 preview 完整且标签正确', () => {
    const t = makeCtx();
    const pid = applyOps(t.ctx, [{ op: 'project.create', title: 'P' }], meta());
    const p = Object.values(pid.created)[0]!;
    const c2 = applyOps(
      t.ctx,
      [
        { op: 'project.item.add', projectId: p, grp: 0, text: 'A' },
        { op: 'project.item.add', projectId: p, grp: 0, text: 'B' },
      ],
      meta(),
    );
    const detail = getChange(t.db, t.clock, c2.changeId!);
    expect(detail!.preview).toHaveLength(2);
    expect(detail!.preview[0]?.label).toContain('1-4');
    expect(detail!.preview[1]?.label).toContain('1-5');
    expect(detail!.previewUnavailable).toBeUndefined();
  });
});
