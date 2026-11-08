/**
 * router.parse / href 互为逆操作（docs/06 §2，Phase 3 测试 1）。
 */

import { describe, expect, it } from 'vitest';
import { href, parse, shift } from '../src/router.js';
import type { Route } from '../src/router.js';

const cases: Route[] = [
  { view: 'day' },
  { view: 'day', date: '2026-11-09' },
  { view: 'month' },
  { view: 'month', date: '2026-11' },
  { view: 'project' },
  { view: 'project', id: '3f2a1b6c-0d4e-5f60-91a2-b3c4d5e6f708' },
  { view: 'yearly', date: '2026' },
  { view: 'cards', date: '2026' },
  { view: 'review', date: '2026' },
  { view: 'calendar' },
  { view: 'activity' },
];

describe('router.parse / href', () => {
  it('每个 Route 都满足 parse(href(r)) === r', () => {
    for (const r of cases) {
      expect(parse(href(r))).toEqual(r);
    }
  });

  it('docs/06 §2 表的 hash 全部正确解析', () => {
    expect(parse('#/day/2026-11-09')).toEqual({ view: 'day', date: '2026-11-09' });
    expect(parse('#/day')).toEqual({ view: 'day' });
    expect(parse('#/month/2026-11')).toEqual({ view: 'month', date: '2026-11' });
    expect(parse('#/project/abc')).toEqual({ view: 'project', id: 'abc' });
    expect(parse('#/yearly/2026')).toEqual({ view: 'yearly', date: '2026' });
    expect(parse('#/cards/2026')).toEqual({ view: 'cards', date: '2026' });
    expect(parse('#/review/2026')).toEqual({ view: 'review', date: '2026' });
    expect(parse('#/calendar')).toEqual({ view: 'calendar' });
    expect(parse('#/activity')).toEqual({ view: 'activity' });
  });

  it('空 / 非法 hash 回落到日视图', () => {
    expect(parse('')).toEqual({ view: 'day' });
    expect(parse('#/')).toEqual({ view: 'day' });
    expect(parse('#/nope/1')).toEqual({ view: 'day' });
  });

  it('href 输出以 #/<view> 开头', () => {
    expect(href({ view: 'day', date: '2026-11-09' })).toBe('#/day/2026-11-09');
    expect(href({ view: 'calendar' })).toBe('#/calendar');
  });
});

describe('router.shift（与 prototype shift() 步进一致）', () => {
  it('日 ±1 天，跨月进位', () => {
    expect(shift({ view: 'day', date: '2026-11-30' }, 1)).toEqual({
      view: 'day',
      date: '2026-12-01',
    });
    expect(shift({ view: 'day', date: '2026-01-01' }, -1)).toEqual({
      view: 'day',
      date: '2025-12-31',
    });
  });
  it('月 ±1，跨年进位', () => {
    expect(shift({ view: 'month', date: '2026-12' }, 1)).toEqual({
      view: 'month',
      date: '2027-01',
    });
    expect(shift({ view: 'month', date: '2026-01' }, -1)).toEqual({
      view: 'month',
      date: '2025-12',
    });
  });
  it('年视图 ±1 年', () => {
    expect(shift({ view: 'yearly', date: '2026' }, 1)).toEqual({
      view: 'yearly',
      date: '2027',
    });
  });
});
