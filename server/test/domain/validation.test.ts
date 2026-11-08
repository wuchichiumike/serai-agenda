/**
 * Phase 1 测试 8（docs/10）：非法输入返回 ValidationError。
 */

import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { applyOps } from '../../src/domain/apply.js';
import { toErrorBody } from '../../src/errors.js';
import { makeCtx, meta } from '../util.js';

describe('非法输入 → ValidationError（docs/10 Phase 1 #8）', () => {
  const cases: [string, unknown[]][] = [
    ['2 月 30 日', [{ op: 'slot.set', date: '2026-02-30', hour: 9, text: 'x' }]],
    ['2026 平年 2 月 29 日', [{ op: 'day.patch', date: '2026-02-29', mood: 1 }]],
    ['hour 25', [{ op: 'slot.set', date: '2026-11-09', hour: 25, text: 'x' }]],
    ['hour 4', [{ op: 'slot.clear', date: '2026-11-09', hour: 4 }]],
    ['rate 6', [{ op: 'month.patch', month: '2026-11', rate: 6 }]],
    ['空 patch', [{ op: 'day.patch', date: '2026-11-09' }]],
    [
      '空 patch（todo）',
      [{ op: 'todo.patch', id: '3f2504e0-4f89-41d3-9a0c-42495f2b8a77' }],
    ],
    ['非 UUID id', [{ op: 'todo.delete', id: 'abc' }]],
    ['空数组', []],
    ['年份越界', [{ op: 'year.patch', year: 1900, notes: 'x' }]],
  ];

  it.each(cases)('%s', (_name, ops) => {
    const { ctx } = makeCtx();
    let err: unknown;
    try {
      applyOps(ctx, ops, meta());
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ZodError);
    const { status, body } = toErrorBody(err);
    expect(status).toBe(400);
    expect(body.error.code).toBe('ValidationError');
  });
});
