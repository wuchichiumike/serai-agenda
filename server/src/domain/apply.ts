/**
 * 统一写入协议 applyOps（docs/03 §3、docs/05 domain/apply.ts）。
 * 所有写入（网页、网站 agent、dsh 插件、撤销恢复）都走这里，没有例外（D4）。
 */

import { randomUUID } from 'node:crypto';
import {
  SUMMARY_MAX_LEN,
  parseOps,
  todayYmd,
  type Op,
  type OpPreview,
} from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { tx } from '../db/tx.js';
import { coalesceSummary, findCoalesceTarget, type ApplyMeta } from './coalesce.js';
import { preassignIds } from './ops/common.js';
import { handlerFor } from './ops/index.js';
import type { ApplyExtra } from './ops/types.js';
import { fingerprint, readRow, scopesOfKey, type EntityKey, type Row } from './rows.js';
import { summarize } from './summarize.js';

export type { ApplyMeta };

export type ApplyResult = {
  changeId: string | null;
  noop: boolean;
  scopes: string[];
  summary: string;
  /** 临时序号 → 服务端生成的真实 id */
  created: Record<string, string>;
  preview: OpPreview[];
};

function clampSummary(s: string): string {
  return s.length > SUMMARY_MAX_LEN ? `${s.slice(0, SUMMARY_MAX_LEN - 1)}…` : s;
}

type TxOut = {
  changeId: string;
  scopes: string[];
  summary: string;
  noop: boolean;
};

export function applyOps(ctx: AppCtx, rawOps: unknown, meta: ApplyMeta): ApplyResult {
  const ops = parseOps(rawOps); // 失败抛 ZodError → 400（03 §3 步骤 1）
  const created: Record<string, string> = {};
  preassignIds(ops, created);

  const now = ctx.clock.now();
  const today = todayYmd(now, ctx.config.tzName);
  const db = ctx.db;
  let previews: OpPreview[] = [];

  const out = tx(db, (): TxOut => {
    // 3+4. [P0-1] keys/before 与顺序执行合并收集：每个 Op 的 touches 在
    // 它自己写入前、按事务内最新状态解析（同批第 2 个起的 item/group.add
    // 的新行键才能进快照）；addKey 首次记录 = 该键第一次被写前的状态。
    const keys: EntityKey[] = [];
    const before: Record<EntityKey, Row | null> = {};
    const addKey = (k: EntityKey, snap?: Row | null): void => {
      if (k in before) return;
      before[k] = snap !== undefined ? snap : readRow(db, k);
      keys.push(k);
    };
    previews = [];
    for (const op of ops) {
      const h = handlerFor(op);
      const extra: ApplyExtra = { keys: [], before: {} };
      for (const k of h.touches(op, db)) addKey(k);
      previews.push(h.preview(op, db, today));
      h.apply(op, db, now, created, extra);
      for (const k of extra.keys) addKey(k, extra.before[k] ?? null);
    }

    // 5. 写后快照；去掉指纹相同的键（无效写）
    const after: Record<EntityKey, Row | null> = {};
    const changed: EntityKey[] = [];
    for (const k of keys) {
      const a: Row | null = readRow(db, k);
      after[k] = a;
      if (fingerprint(before[k] ?? null) !== fingerprint(a)) changed.push(k);
    }
    if (changed.length === 0) {
      return { changeId: '', scopes: [], summary: '', noop: true };
    }

    // [P1-2] 有效变化键分别按写前/写后行计算 scope 并去重：
    // todo 跨月移动同时通知源月与目标月（新增/删除一侧为 null 时自然单侧）
    const scopes = [
      ...new Set(
        changed.flatMap((k) => [
          ...scopesOfKey(k, before[k] ?? null),
          ...scopesOfKey(k, after[k] ?? null),
        ]),
      ),
    ];
    const afterFp: Record<EntityKey, string> = {};
    for (const k of changed) afterFp[k] = fingerprint(after[k] ?? null);
    const summary = clampSummary(meta.summary?.trim() || summarize(ops, previews));

    // 6. 合并判断（03 §4）：命中就 UPDATE 已有 change，否则 INSERT
    const target = findCoalesceTarget(db, ctx.clock, meta, ops);
    if (target) {
      let merged: Op[];
      try {
        merged = [...(JSON.parse(target.ops) as Op[]), ...ops];
      } catch {
        merged = ops;
      }
      // [P0-2] before 与 after_fp 同步合并：合并组只追加新变化键，
      // 保持「before 键集 ⊇ after_fp 键集且撤销恢复的每个键都受冲突检查」
      let mergedBefore: Record<EntityKey, Row | null>;
      try {
        mergedBefore = JSON.parse(target.before) as Record<EntityKey, Row | null>;
      } catch {
        mergedBefore = {};
      }
      for (const k of changed) if (!(k in mergedBefore)) mergedBefore[k] = before[k] ?? null;
      // [P1-3] 合并命中只确定一次最终 summary，UPDATE 与返回共用
      const finalSummary = clampSummary(
        meta.coalesceKey ? coalesceSummary(meta.coalesceKey, today) : summary,
      );
      db.prepare(
        `UPDATE changes SET ops = ?, before = ?, after_fp = ?, updated_at = ?, summary = ? WHERE id = ?`,
      ).run(
        JSON.stringify(merged),
        JSON.stringify(mergedBefore),
        JSON.stringify({ ...JSON.parse(target.after_fp), ...afterFp }),
        now,
        finalSummary,
        target.id,
      );
      return { changeId: target.id, scopes, summary: finalSummary, noop: false };
    }

    const changeId = randomUUID();
    db.prepare(
      `INSERT INTO changes(id, at, updated_at, user_id, session_id, source, summary, ops, before, after_fp, scopes, proposal_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      changeId,
      now,
      now,
      meta.userId,
      meta.sessionId ?? null,
      meta.source,
      summary,
      JSON.stringify(ops),
      // [P0-2] before 与 after_fp 同步只保留有效变化键（03 §3 步骤 5 的完整语义）
      JSON.stringify(Object.fromEntries(changed.map((k) => [k, before[k] ?? null]))),
      JSON.stringify(afterFp),
      JSON.stringify(scopes),
      meta.proposalId ?? null,
    );
    return { changeId, scopes, summary, noop: false };
  });

  // 8. COMMIT 后推送
  if (!out.noop) {
    ctx.bus.publish({
      type: 'change',
      changeId: out.changeId,
      scopes: out.scopes,
      source: meta.source,
      originSession: meta.sessionId,
    });
  }

  return {
    changeId: out.noop ? null : out.changeId,
    noop: out.noop,
    scopes: out.scopes,
    summary: out.summary,
    created,
    preview: previews,
  };
}
