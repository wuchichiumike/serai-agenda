/**
 * Phase 1 测试 6（docs/10）：yearStats 只读统计（docs/02 §4）。
 */

import { describe, expect, it } from 'vitest';
import { applyOps } from '../../src/domain/apply.js';
import { yearStats } from '../../src/query/stats.js';
import { getYearView } from '../../src/query/year.js';
import { makeCtx, meta } from '../util.js';

describe('yearStats', () => {
  it('只统计非空标题；城市 trim 去重、只算已勾选', () => {
    const { ctx, db } = makeCtx();
    applyOps(
      ctx,
      [
        { op: 'reading.add', year: 2026, title: '沙丘' },
        { op: 'reading.add', year: 2026, title: '   ' }, // 空标题不算
        { op: 'reading.add', year: 2026, title: '' },
        { op: 'movie.add', year: 2026, title: '沙丘2' },
        { op: 'movie.add', year: 2026 }, // 无标题
        {
          op: 'list.add',
          year: 2026,
          list: 'travel',
          city: ' 大阪 ',
          text: '吃寿司',
          done: true,
        },
        {
          op: 'list.add',
          year: 2026,
          list: 'travel',
          city: '大阪',
          text: '逛',
          done: true,
        }, // trim 后重复
        {
          op: 'list.add',
          year: 2026,
          list: 'travel',
          city: '京都',
          text: '散步',
          done: false,
        }, // 未勾选
        { op: 'list.add', year: 2026, list: 'wish', text: '买相机', done: true },
        { op: 'list.add', year: 2026, list: 'wish', text: '学陶艺' },
        { op: 'list.add', year: 2026, list: 'wish', text: '  ' }, // 空文本不算
      ],
      meta(),
    );
    const s = yearStats(db, 2026);
    expect(s.books).toBe(1);
    expect(s.movies).toBe(1);
    expect(s.cities).toBe(1);
    expect(s.cityList).toEqual(['大阪']);
    expect(s.wishFilled).toBe(2);
    expect(s.wishDone).toBe(1);

    const y = getYearView(db, 2026);
    expect(y.stats).toEqual(s);
    expect(y.wish).toHaveLength(3); // 视图本身包含所有行（含空文本）
    expect(y.planRate).toBe(0);
    expect(y.notes).toBe('');
  });
});
