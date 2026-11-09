/**
 * 变更摘要文案（docs/03 §6）。最长 120 字。
 */

import type { Op, OpPreview } from '@serai-agenda/shared';
import { SUMMARY_MAX_LEN } from '@serai-agenda/shared';

function one(op: Op, p: OpPreview): string {
  switch (p.kind) {
    case 'add':
      return p.after ? `${p.label} 新增：${p.after}` : `${p.label} 新增`;
    case 'del':
      // [Project-v2] 摘要已自带动词（如「彻底删除项目《X》」）时不再加前缀
      if (/^(彻底)?删除/.test(p.label)) return p.label;
      return `删除 ${p.label}${p.before ? `：${p.before}` : ''}`;
    case 'move':
      return `${p.label}${p.after ? `：${p.after}` : ''}`;
    case 'todo':
      if (
        op.op === 'todo.add' ||
        op.op === 'list.add' ||
        op.op === 'reading.add' ||
        op.op === 'movie.add'
      ) {
        return p.after ? `${p.label}：+ ${p.after}` : `${p.label}：新增`;
      }
      if (op.op === 'todo.delete')
        return p.before ? `${p.label}：- ${p.before}` : `${p.label}：删除`;
      return `${p.label}${p.after ? `：${p.after}` : p.before ? `：${p.before}` : ''}`;
    case 'mod':
    default:
      return `${p.label}${p.after !== undefined ? `：${p.after}` : ''}`;
  }
}

export function summarize(ops: Op[], previews: OpPreview[]): string {
  if (ops.length === 0) return '';
  const first = one(ops[0]!, previews[0]!);
  const s = ops.length === 1 ? first : `${first} 等 ${ops.length} 项`;
  return s.length > SUMMARY_MAX_LEN ? `${s.slice(0, SUMMARY_MAX_LEN - 1)}…` : s;
}
