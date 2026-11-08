/**
 * 提案（docs/07 §5）。提案只生成不落库；apply 时校验指纹（base_fp），
 * 一致才走 applyOps（source='web-agent'），不一致改 stale 并抛 ProposalStale。
 * 撤销统一走 /api/changes/:id/undo，undoChange 已同步把提案置为 undone（03 §8）。
 */

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { OpsSchema, type Op, type OpPreview, type ProposalView } from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { tx } from '../db/tx.js';
import { AppError } from '../errors.js';
import { previewOps } from '../domain/preview.js';
import { fingerprint, readRow, type EntityKey } from '../domain/rows.js';
import { handlerFor } from '../domain/ops/index.js';
import type { AuthInfo } from '../http/guards.js';
import { applyOps } from '../domain/apply.js';

export type ProposalRow = {
  id: string;
  conversation_id: string;
  message_id: string | null;
  ops: string;
  preview: string;
  base_fp: string;
  status: ProposalView['status'];
  change_id: string | null;
  summary: string;
  created_at: number;
  updated_at: number;
};

export function toView(row: ProposalRow): ProposalView {
  return {
    id: row.id,
    status: row.status,
    preview: JSON.parse(row.preview) as OpPreview[],
    ...(row.change_id ? { changeId: row.change_id } : {}),
  };
}

/** ops 校验 + preview（preview 抛 Op 错误时不创建提案，错误原样上抛给调用方处理） */
export function createProposal(
  ctx: AppCtx,
  input: { conversationId: string; messageId: string; ops: unknown; summary: string },
): ProposalView {
  const ops = OpsSchema.parse(input.ops) as Op[];
  const preview = previewOps(ctx, ops);
  const baseFp: Record<EntityKey, string> = {};
  for (const op of ops)
    for (const k of handlerFor(op).touches(op, ctx.db)) {
      if (!(k in baseFp)) baseFp[k] = fingerprint(readRow(ctx.db, k));
    }
  const id = randomUUID();
  const now = ctx.clock.now();
  ctx.db
    .prepare(
      `INSERT INTO proposals(id, conversation_id, message_id, ops, preview, base_fp, status, summary, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    )
    .run(
      id,
      input.conversationId,
      input.messageId,
      JSON.stringify(ops),
      JSON.stringify(preview),
      JSON.stringify(baseFp),
      input.summary,
      now,
      now,
    );
  return { id, status: 'pending', preview };
}

export function getProposalRow(db: DatabaseSync, id: string): ProposalRow | undefined {
  return db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as
    | ProposalRow
    | undefined;
}

export function applyProposal(
  ctx: AppCtx,
  id: string,
  auth: AuthInfo,
): { changeId: string | null; scopes: string[] } {
  const db = ctx.db;
  const row = getProposalRow(db, id);
  if (!row) throw new AppError('NotFound', '提案不存在');
  if (row.status !== 'pending')
    throw new AppError('Conflict', `提案不是待确认状态（${row.status}）`);

  const ops = JSON.parse(row.ops) as Op[];
  const baseFp = JSON.parse(row.base_fp) as Record<EntityKey, string>;

  type Out =
    | { stale: true }
    | { stale: false; changeId: string | null; scopes: string[] };

  const out = tx(db, (): Out => {
    for (const [key, fp] of Object.entries(baseFp)) {
      if (fingerprint(readRow(db, key as EntityKey)) !== fp) {
        db.prepare("UPDATE proposals SET status = 'stale', updated_at = ? WHERE id = ?").run(
          ctx.clock.now(),
          id,
        );
        return { stale: true };
      }
    }
    const r = applyOps(ctx, ops, {
      userId: auth.userId,
      sessionId: auth.sessionId,
      source: 'web-agent',
      proposalId: id,
      summary: row.summary || undefined,
    });
    db.prepare(
      "UPDATE proposals SET status = 'applied', change_id = ?, updated_at = ? WHERE id = ?",
    ).run(r.changeId, ctx.clock.now(), id);
    return { stale: false, changeId: r.changeId, scopes: r.scopes };
  });

  if (out.stale)
    throw new AppError('ProposalStale', '数据已变化，请重新描述', { proposalId: id });
  return { changeId: out.changeId, scopes: out.scopes };
}

export function discardProposal(ctx: AppCtx, id: string): void {
  const row = getProposalRow(ctx.db, id);
  if (!row) throw new AppError('NotFound', '提案不存在');
  if (row.status !== 'pending')
    throw new AppError('Conflict', `提案不是待确认状态（${row.status}）`);
  ctx.db
    .prepare("UPDATE proposals SET status = 'discarded', updated_at = ? WHERE id = ?")
    .run(ctx.clock.now(), id);
}

export function listProposals(db: DatabaseSync, conversationId: string): ProposalView[] {
  const rows = db
    .prepare(
      'SELECT * FROM proposals WHERE conversation_id = ? ORDER BY created_at ASC',
    )
    .all(conversationId) as ProposalRow[];
  return rows.map(toView);
}
