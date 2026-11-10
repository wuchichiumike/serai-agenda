/**
 * 撤销（docs/03 §8）与变更列表（docs/04 §3 写入）。
 */

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  todayYmd,
  type ChangeBrief,
  type ChangeDetail,
  type Op,
  type OpPreview,
  type Role,
} from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { readOnlySimulation, tx } from '../db/tx.js';
import { AppError } from '../errors.js';
import type { ChangeRow } from './coalesce.js';
import { handlerFor } from './ops/index.js';
import type { ApplyExtra } from './ops/types.js';
import {
  deleteOrder,
  fingerprint,
  readRow,
  restoreOrder,
  restoreRow,
  scopesOfKey,
  type EntityKey,
  type Row,
} from './rows.js';

const UNDO_WINDOW_MS = 30 * 86400_000; // 撤销快照保留 30 天（docs/05）

function rowDigest(row: Row | null): string {
  if (row === null) return '（已删除）';
  const s = JSON.stringify(row);
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
}

export function undoChange(
  ctx: AppCtx,
  changeId: string,
  meta: { userId: string; role: Role; sessionId?: string; force?: boolean },
): { changeId: string; scopes: string[] } {
  const db = ctx.db;
  const row = db.prepare('SELECT * FROM changes WHERE id = ?').get(changeId) as
    ChangeRow | undefined;
  if (!row) throw new AppError('NotFound', '变更记录不存在');
  if (row.undone_by) throw new AppError('Conflict', '该修改已被撤销');
  if (meta.role === 'agent' && row.user_id !== meta.userId) {
    throw new AppError('Forbidden', '只能撤销自己的修改');
  }

  const now = ctx.clock.now();
  const result = tx(db, () => {
    const before = JSON.parse(row.before) as Record<EntityKey, Row | null>;
    const afterFp = JSON.parse(row.after_fp) as Record<EntityKey, string>;

    // 2. 指纹比对：有不一致的键且未 force → UndoConflict
    const mismatched: { key: EntityKey; current: string }[] = [];
    for (const [k, fp] of Object.entries(afterFp)) {
      if (fingerprint(readRow(db, k)) !== fp)
        mismatched.push({ key: k, current: rowDigest(readRow(db, k)) });
    }
    // [P0-2] 旧记录兼容：before 有、after_fp 无的键 = 该 change 没动过的
    // 「无效写」键（修复前持久化的缺陷格式）。期望现值仍等于写前值；
    // 不等说明有后续写入，报 UndoConflict，且这些键不参与恢复。
    const restored: Record<EntityKey, Row | null> = {};
    for (const [k, v] of Object.entries(before)) {
      if (k in afterFp) {
        restored[k] = v;
        continue;
      }
      if (fingerprint(readRow(db, k)) !== fingerprint(v))
        mismatched.push({ key: k, current: rowDigest(readRow(db, k)) });
    }
    if (mismatched.length > 0 && !meta.force) {
      throw new AppError('UndoConflict', '数据已被后续修改', { keys: mismatched });
    }

    // 3. restoreRow：父表先恢复，子表先删除（FK 安全）
    const restoreKeys = restoreOrder(
      Object.entries(restored)
        .filter(([, v]) => v !== null)
        .map(([k]) => k),
    );
    const deleteKeys = deleteOrder(
      Object.entries(restored)
        .filter(([, v]) => v === null)
        .map(([k]) => k),
    );
    const allKeys = [...restoreKeys, ...deleteKeys];
    // undo 自身的写前快照 = 撤销前的当前状态
    const newBefore: Record<EntityKey, Row | null> = {};
    for (const k of allKeys) newBefore[k] = readRow(db, k);
    for (const k of restoreKeys) restoreRow(db, k, before[k] ?? null, now);
    for (const k of deleteKeys) restoreRow(db, k, null, now);

    const newAfterFp: Record<EntityKey, string> = {};
    for (const k of allKeys) newAfterFp[k] = fingerprint(readRow(db, k));
    // [P1-2] 撤销前行（newBefore = 被撤销 change 的写后态）与撤销后行双侧 scope，
    // 跨月移动的源月/目标月都要通知；撤销 add（恢复=删行）时撤销前行仍带月份
    const scopes = [
      ...new Set(
        allKeys.flatMap((k) => [
          ...scopesOfKey(k, newBefore[k] ?? null),
          ...scopesOfKey(k, readRow(db, k) ?? before[k] ?? null),
        ]),
      ),
    ];

    // 4. 新写一条 source='undo' 的 change（撤销本身也能再撤销）
    const id = randomUUID();
    db.prepare(
      `INSERT INTO changes(id, at, updated_at, user_id, session_id, source, summary, ops, before, after_fp, scopes, undo_of)
       VALUES (?, ?, ?, ?, ?, 'undo', ?, '[]', ?, ?, ?, ?)`,
    ).run(
      id,
      now,
      now,
      meta.userId,
      meta.sessionId ?? null,
      `撤销：${row.summary}`.slice(0, 120),
      JSON.stringify(newBefore),
      JSON.stringify(newAfterFp),
      JSON.stringify(scopes),
      row.id,
    );
    // 5. 回填 undone_by；关联提案置为 undone
    db.prepare('UPDATE changes SET undone_by = ? WHERE id = ?').run(id, row.id);
    if (row.proposal_id) {
      db.prepare(
        "UPDATE proposals SET status = 'undone', updated_at = ? WHERE id = ?",
      ).run(now, row.proposal_id);
    }
    return { id, scopes };
  });

  // 6. COMMIT 后推送
  ctx.bus.publish({
    type: 'change',
    changeId: result.id,
    scopes: result.scopes,
    source: 'undo',
    originSession: meta.sessionId,
  });
  return { changeId: result.id, scopes: result.scopes };
}

function undoable(row: ChangeRow, now: number): boolean {
  return row.undone_by === null && row.before !== '{}' && now - row.at <= UNDO_WINDOW_MS;
}

function toBrief(row: ChangeRow & { username: string }, now: number): ChangeBrief {
  const brief: ChangeBrief = {
    id: row.id,
    at: row.at,
    source: row.source,
    summary: row.summary,
    username: row.username,
    undoable: undoable(row, now),
  };
  if (row.undone_by) brief.undoneBy = row.undone_by;
  return brief;
}

const LIST_SQL = `
  SELECT c.*, u.username FROM changes c
  JOIN users u ON u.id = c.user_id
  WHERE (? IS NULL OR c.at < (SELECT at FROM changes WHERE id = ?))
  ORDER BY c.at DESC, c.id DESC
  LIMIT ?`;

export function listChanges(
  db: DatabaseSync,
  clock: AppCtx['clock'],
  opts: { limit: number; before?: string },
): ChangeBrief[] {
  const rows = db
    .prepare(LIST_SQL)
    .all(
      opts.before ?? null,
      opts.before ?? null,
      Math.max(1, Math.min(opts.limit, 100)),
    ) as (ChangeRow & { username: string })[];
  const now = clock.now();
  return rows.map((r) => toBrief(r, now));
}

export function getChange(
  db: DatabaseSync,
  clock: AppCtx['clock'],
  id: string,
): ChangeDetail | null {
  const row = db
    .prepare(
      'SELECT c.*, u.username FROM changes c JOIN users u ON u.id = c.user_id WHERE c.id = ?',
    )
    .get(id) as (ChangeRow & { username: string }) | undefined;
  if (!row) return null;

  const now = clock.now();
  const brief = toBrief(row, now);

  let ops: Op[];
  try {
    const parsed = JSON.parse(row.ops) as unknown;
    if (!Array.isArray(parsed)) throw new Error('bad ops');
    ops = parsed as Op[];
  } catch {
    // [P1-4] ops 本身损坏：无法诚实重放
    return { ...brief, ops: [], preview: [], previewUnavailable: true };
  }

  // [P1-4] 撤销记录 ops=[]：preview 稳定为空，不算降级
  if (ops.length === 0) return { ...brief, ops, preview: [] };

  let before: Record<EntityKey, Row | null>;
  try {
    const parsed = row.before ? (JSON.parse(row.before) as unknown) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('bad before');
    }
    before = parsed as Record<EntityKey, Row | null>;
    // [P1-4] 非空 ops 的 change 必有写前快照键；空对象视为缺失
    if (Object.keys(before).length === 0) throw new Error('empty before');
  } catch {
    // [P1-4] before 缺失/损坏：不基于现值伪造 preview
    return { ...brief, ops, preview: [], previewUnavailable: true };
  }

  // [P1-4] 历史 preview 在只读模拟事务里构造（changes 表不存 preview）：
  // 先把写前快照播种回模拟库（父先恢复、子先删除，FK 安全），
  // 再顺序 preview+apply——读到的是该 change 的写前状态，
  // 不再被后续修改污染，也不会因行已存在而整批截断。
  const today = todayYmd(now, 'UTC');
  let unavailable = false;
  const previews = readOnlySimulation(db, () => {
    const acc: OpPreview[] = [];
    try {
      const restoreKeys = restoreOrder(
        Object.entries(before)
          .filter(([, v]) => v !== null)
          .map(([k]) => k),
      );
      const deleteKeys = deleteOrder(
        Object.entries(before)
          .filter(([, v]) => v === null)
          .map(([k]) => k),
      );
      for (const k of restoreKeys) restoreRow(db, k, before[k] ?? null, now);
      for (const k of deleteKeys) restoreRow(db, k, null, now);
      for (const op of ops) {
        const h = handlerFor(op);
        const extra: ApplyExtra = { keys: [], before: {} };
        const p = h.preview(op, db, today);
        h.apply(op, db, now, {}, extra);
        acc.push(p);
      }
    } catch {
      // [P1-4] 播种或重放失败：保留已构造的部分并显式标记降级，不伪造
      unavailable = true;
    }
    return acc;
  });

  const detail: ChangeDetail = { ...brief, ops, preview: previews };
  if (unavailable) detail.previewUnavailable = true;
  return detail;
}
