/**
 * Phase 1 测试 7（docs/10）：规范化。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { getDayView } from '../../src/query/day.js';
import { getMonthView } from '../../src/query/month.js';
import { makeCtx, meta } from '../util.js';

describe('文本规范化（docs/02 §2）', () => {
  it('slot 写入空白文本 = 删除该行', () => {
    const { ctx, db } = makeCtx();
    applyOps(
      ctx,
      [{ op: 'slot.set', date: '2026-11-09', hour: 9, text: '开会' }],
      meta(),
    );
    expect(getDayView(db, '2026-11-09').slots['9']).toBe('开会');
    applyOps(ctx, [{ op: 'slot.set', date: '2026-11-09', hour: 9, text: '   ' }], meta());
    expect(getDayView(db, '2026-11-09').slots['9']).toBeUndefined();
    // 行被物理删除，不是空串
    const n = db
      .prepare('SELECT COUNT(*) AS n FROM slots WHERE date = ?')
      .get('2026-11-09') as {
      n: number;
    };
    expect(n.n).toBe(0);
  });

  it('单行字段：换行替换为空格并 trim', () => {
    const { ctx, db } = makeCtx();
    applyOps(
      ctx,
      [
        {
          op: 'slot.set',
          date: '2026-11-09',
          hour: 10,
          text: '  写\n论文\r\nSection 3  ',
        },
      ],
      meta(),
    );
    expect(getDayView(db, '2026-11-09').slots['10']).toBe('写 论文 Section 3');
  });

  it('长文本字段：CRLF 统一为 LF，保留换行', () => {
    const { ctx, db } = makeCtx();
    applyOps(ctx, [{ op: 'day.patch', date: '2026-11-09', grid: 'a\r\nb\nc' }], meta());
    expect(getDayView(db, '2026-11-09').grid).toBe('a\nb\nc');
  });

  it('todo 文本规范化', () => {
    const { ctx, db } = makeCtx();
    applyOps(ctx, [{ op: 'todo.add', month: '2026-11', text: ' 买\n打印纸 ' }], meta());
    const m = getMonthView(db, '2026-11');
    expect(m.todos[0]!.text).toBe('买 打印纸');
  });

  it('noop 写入：内容没变时 changeId 为 null（03 §3 步骤 5）', () => {
    const { ctx } = makeCtx();
    applyOps(
      ctx,
      [{ op: 'slot.set', date: '2026-11-09', hour: 9, text: '开会' }],
      meta(),
    );
    const r = applyOps(
      ctx,
      [{ op: 'slot.set', date: '2026-11-09', hour: 9, text: '开会' }],
      meta(),
    );
    expect(r.noop).toBe(true);
    expect(r.changeId).toBeNull();
  });
});
