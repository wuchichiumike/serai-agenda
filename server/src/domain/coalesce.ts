/**
 * 合并（coalesce，docs/03 §4）：网页逐字输入时，同一 session、同一字段、
 * 60 秒内、未被撤销的最近一条 change 会被追加合并。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { Op } from '@serai-agenda/shared';
import { COALESCE_WINDOW_MS } from '@serai-agenda/shared';
import type { Clock } from '../ctx.js';
import { formatDateLabel } from './labels.js';
import type { Source } from '../ctx.js';

export type ChangeRow = {
  id: string;
  at: number;
  updated_at: number;
  user_id: string;
  session_id: string | null;
  source: Source;
  summary: string;
  ops: string;
  before: string;
  after_fp: string;
  scopes: string;
  undone_by: string | null;
  undo_of: string | null;
  proposal_id: string | null;
};

export type ApplyMeta = {
  userId: string;
  sessionId?: string;
  source: Source;
  summary?: string;
  proposalId?: string;
  coalesceKey?: string;
};

/** 字段中文标签（合并 summary 用） */
const FIELD_LABELS: Record<string, string> = {
  grid: '方格区',
  summary: '小结',
  mood: '心情',
  weather: '天气',
  rate: '碎银几两',
  income: '收入',
  expense: '支出',
  balance: '结余',
  saving: '储蓄',
  name: '名称',
  text: '内容',
  title: '标题',
  city: '城市',
  done: '勾选',
  priority: 'Priority',
  date: '日期',
  goals: '事项目标',
  week_mask: '周计划',
  plan_rate: 'Yearly Plan',
  notes: '点阵区',
  sentence: '一句话',
  moments: '难忘的瞬间',
  moments_rate: '瞬间评分',
  author: '作者',
  note: '笔记',
};

function patchField(op: Op, keys: string[]): string | null {
  const given = keys.filter((k) => (op as Record<string, unknown>)[k] !== undefined);
  return given.length === 1 ? given[0]! : null;
}

/**
 * 该 Op 是否只写「一个实体的一个字段」；是则返回字段键
 * （EntityKey + '#' + 列名，如 slots:2026-11-09/9、days:2026-11-09#summary）。
 */
export function fieldKeyOfOp(op: Op): string | null {
  switch (op.op) {
    case 'slot.set':
    case 'slot.clear':
      return `slots:${op.date}/${op.hour}`;
    case 'day.patch': {
      const f = patchField(op, ['grid', 'summary', 'mood', 'weather']);
      return f ? `days:${op.date}#${f}` : null;
    }
    case 'month.patch': {
      const f = patchField(op, ['rate', 'income', 'expense', 'balance', 'saving']);
      return f ? `months:${op.month}#${f}` : null;
    }
    case 'todo.patch': {
      const f = patchField(op, ['text', 'done', 'month']);
      return f ? `todos:${op.id}#${f}` : null;
    }
    case 'habit.patch':
      return op.name !== undefined ? `habits:${op.month}/${op.idx}#name` : null;
    case 'year.patch': {
      const f = patchField(op, [
        'plan_rate',
        'planRate',
        'notes',
        'sentence',
        'moments',
        'momentsRate',
      ]);
      return f ? `years:${op.year}#${f}` : null;
    }
    case 'list.patch': {
      const f = patchField(op, ['text', 'city', 'done']);
      return f ? `list_items:${op.id}#${f}` : null;
    }
    case 'reading.patch': {
      const f = patchField(op, ['title', 'author', 'rate', 'note']);
      return f ? `readings:${op.id}#${f}` : null;
    }
    case 'movie.patch': {
      const f = patchField(op, ['title', 'released', 'rate', 'note']);
      return f ? `movies:${op.id}#${f}` : null;
    }
    case 'project.patch': {
      const f = patchField(op, [
        'title',
        'priority',
        'date',
        'mood',
        'goals',
        'summary',
        'weekMask',
      ]);
      return f ? `projects:${op.id}#${f}` : null;
    }
    case 'project.item': {
      const f = patchField(op, ['text', 'done']);
      return f ? `project_items:${op.projectId}/${op.grp}/${op.idx}#${f}` : null;
    }
    default:
      return null;
  }
}

/** 整组 Op 是否合并到同一个字段键；是 → 该键，否 → null */
export function fieldKeyOfOps(ops: Op[]): string | null {
  if (ops.length === 0) return null;
  const first = fieldKeyOfOp(ops[0]!);
  if (first === null) return null;
  return ops.every((o) => fieldKeyOfOp(o) === first) ? first : null;
}

/**
 * 找到可合并的目标 change（docs/03 §4 全部条件）：
 * source='web'、有 coalesceKey、同 session 最近一条、同字段键、60 秒内、未被撤销。
 */
export function findCoalesceTarget(
  db: DatabaseSync,
  clock: Clock,
  meta: ApplyMeta,
  ops: Op[],
): ChangeRow | null {
  if (meta.source !== 'web' || !meta.coalesceKey || !meta.sessionId) return null;
  const row = db
    .prepare(
      `SELECT * FROM changes WHERE session_id = ? ORDER BY updated_at DESC, at DESC LIMIT 1`,
    )
    .get(meta.sessionId) as ChangeRow | undefined;
  if (!row) return null;
  if (row.undone_by !== null) return null;
  if (clock.now() - row.updated_at > COALESCE_WINDOW_MS) return null;
  let targetOps: Op[];
  try {
    targetOps = JSON.parse(row.ops) as Op[];
  } catch {
    return null;
  }
  if (fieldKeyOfOps(targetOps) !== meta.coalesceKey) return null;
  if (fieldKeyOfOps(ops) !== meta.coalesceKey) return null;
  return row;
}

/** 合并写入时重新生成的摘要：'编辑 11/9 今日小结'（docs/03 §6） */
export function coalesceSummary(coalesceKey: string, today: string): string {
  const [keyPart, field] = coalesceKey.split('#');
  const label = field ? (FIELD_LABELS[field] ?? field) : '';
  if (keyPart?.startsWith('slots:')) {
    const [, dh] = keyPart.split(':');
    const [d, h] = dh!.split('/');
    return `编辑 ${formatDateLabel(d!, today)} ${h}:00`;
  }
  if (keyPart?.startsWith('days:')) {
    const d = keyPart.slice('days:'.length);
    return `编辑 ${formatDateLabel(d, today)} ${label === '小结' ? '今日小结' : label}`;
  }
  return `编辑 ${keyPart}${label ? ` ${label}` : ''}`;
}
