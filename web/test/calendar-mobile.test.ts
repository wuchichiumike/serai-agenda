// @vitest-environment happy-dom
/**
 * 三年年历（手机版）交互回归：
 * 1) 月视图路由日期归一化 monthKeyOf——年历 goto-month 传 YYYY-MM-DD 不再「月份非法」（bug ①）。
 * 2) 年历迷你日格走 cal-pick-day → 弹出放大月历（openDayPicker），桌面模板 goto-day 不受影响（需求 ②）。
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/store.js', () => ({
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
  marks: async () => new Set<string>(['2026-12-24']),
  month: async () => {
    throw new Error('not needed');
  },
}));
vi.mock('../src/router.js', () => ({
  go: vi.fn(),
  currentRoute: () => ({ view: 'calendar' }),
  href: (r: { view: string; date?: string }) => `#/${r.view}${r.date ? '/' + r.date : ''}`,
}));
const openDayPicker = vi.fn();
vi.mock('../src/ui/mcalendar.js', () => ({
  openDayPicker: (d: string) => openDayPicker(d),
  closeSheet: vi.fn(),
}));

import { monthKeyOf } from '../src/views/month.js';
import { renderMobile } from '../src/views/calendar.js';
import { wireMobileView } from '../src/ui/mobile.js';

describe('monthKeyOf（年历 → 月视图日期归一化）', () => {
  it('YYYY-MM-DD（年历 goto-month）取前 7 位', () => {
    expect(monthKeyOf({ view: 'month', date: '2026-11-01' }, '2026-11-09')).toBe('2026-11');
  });
  it('YYYY-MM 原样', () => {
    expect(monthKeyOf({ view: 'month', date: '2027-03' }, '2026-11-09')).toBe('2027-03');
  });
  it('无 date 回落今天的月', () => {
    expect(monthKeyOf({ view: 'month' }, '2026-11-09')).toBe('2026-11');
  });
});

describe('三年年历手机版：日格两级选择', () => {
  it('移动模板用 cal-pick-day，不再直接 goto-day；桌面模板保持 goto-day', async () => {
    const mobileHtml = await renderMobile({ view: 'calendar' });
    expect(mobileHtml).toContain('data-act="cal-pick-day"');
    expect(mobileHtml).not.toContain('data-act="goto-day"');
    expect(mobileHtml).toContain('data-act="goto-month"'); // 进月计划入口不动
    const { render } = await import('../src/views/calendar.js');
    const deskHtml = await render({ view: 'calendar' });
    expect(deskHtml).toContain('data-act="goto-day"');
    expect(deskHtml).not.toContain('cal-pick-day');
  });

  it('点击日格 → 弹出该月放大月历（openDayPicker 收到完整日期）', async () => {
    document.body.innerHTML = `<div id="v">${await renderMobile({ view: 'calendar' })}</div>`;
    const el = document.querySelector<HTMLElement>('[data-act="cal-pick-day"][data-date="2026-12-24"]');
    expect(el).toBeTruthy();
    wireMobileView(document.getElementById('v')!, () => {});
    el!.click();
    expect(openDayPicker).toHaveBeenCalledWith('2026-12-24');
  });
});
