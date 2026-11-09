// @vitest-environment happy-dom
/**
 * 移动端自定义日期/月份选择器单测：
 * buildDayGrid / buildMonthGrid 纯函数（周日起始、42 格、前导空格），
 * openDayPicker / openMonthPicker 渲染与点击导航、Esc 关闭（happy-dom）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/router.js', () => ({
  go: vi.fn(),
  currentRoute: () => ({ view: 'day', date: '2026-11-09' }),
}));
vi.mock('../src/store.js', () => ({
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
}));

import * as router from '../src/router.js';
import {
  buildDayGrid,
  buildMonthGrid,
  closeSheet,
  openDayPicker,
  openMonthPicker,
} from '../src/ui/mcalendar.js';

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
});

afterEach(() => {
  closeSheet();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('openDayPicker · [Project-v2 p3] onPick 回调', () => {
  it('传入 opts.onPick：点日调用回调、不跳路由、关闭 sheet', () => {
    const picked: string[] = [];
    openDayPicker('2026-11-09', { onPick: (d) => picked.push(d) });
    const day = document.querySelector<HTMLElement>('.mcal-day[data-date="2026-11-20"]')!;
    day.click();
    expect(picked).toEqual(['2026-11-20']);
    expect(router.go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400); // 关闭动画 320ms 后移除节点
    expect(document.querySelector('.mcal-scrim')).toBeNull(); // sheet 关闭
  });
  it('不传 opts（现有调用方）：点日照旧跳日计划（零破坏）', () => {
    openDayPicker('2026-11-09');
    document.querySelector<HTMLElement>('.mcal-day[data-date="2026-11-21"]')!.click();
    expect(router.go).toHaveBeenCalledWith({ view: 'day', date: '2026-11-21' });
  });
});

describe('buildDayGrid', () => {
  it('周日起始：2026-11 首格是 11/1（11-01 为周日，前导 0 格）', () => {
    const cells = buildDayGrid(2026, 11);
    expect(cells).toHaveLength(42);
    expect(cells[0]).toBe('2026-11-01');
    expect(new Date('2026-11-01T00:00:00Z').getUTCDay()).toBe(0);
  });

  it('2026-02 前导 0 格（02-01 也是周日），月末补 null 至 42', () => {
    const cells = buildDayGrid(2026, 2);
    expect(cells[0]).toBe('2026-02-01');
    expect(cells.filter((c) => c === null).length).toBe(42 - 28);
    expect(cells[27]).toBe('2026-02-28');
    expect(cells[28]).toBeNull();
  });

  it('2026-10（10-01 为周四）前导 4 个 null', () => {
    const cells = buildDayGrid(2026, 10);
    expect(cells.slice(0, 4)).toEqual([null, null, null, null]);
    expect(cells[4]).toBe('2026-10-01');
    expect(cells[34]).toBe('2026-10-31');
  });
});

describe('buildMonthGrid', () => {
  it('12 个 YYYY-MM，从 1 月到 12 月', () => {
    const months = buildMonthGrid(2026);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe('2026-01');
    expect(months[11]).toBe('2026-12');
  });
});

describe('openDayPicker', () => {
  it('渲染月历：42 格、今天 accent 描边、选中实心 accent', () => {
    openDayPicker('2026-11-15');
    const sheet = document.querySelector<HTMLElement>('.mcal-sheet');
    expect(sheet).not.toBeNull();
    expect(sheet!.getAttribute('role')).toBe('dialog');
    expect(sheet!.getAttribute('aria-modal')).toBe('true');
    expect(sheet!.querySelector('.mcal-title')!.textContent).toBe('2026年11月');
    const days = sheet!.querySelectorAll<HTMLButtonElement>('.mcal-day');
    expect(days).toHaveLength(30);
    expect(sheet!.querySelector('.mcal-day.today')!.dataset.date).toBe('2026-11-09');
    expect(sheet!.querySelector('.mcal-day.sel')!.dataset.date).toBe('2026-11-15');
    expect(sheet!.querySelectorAll('.mcal-wd span')).toHaveLength(7);
    expect(sheet!.querySelector('.mcal-wd span')!.textContent).toBe('日');
  });

  it('点日 → router.go({view:day,date}) 并关闭', () => {
    openDayPicker('2026-11-15');
    const btn = document.querySelector<HTMLButtonElement>('.mcal-day[data-date="2026-11-20"]')!;
    btn.click();
    expect(router.go).toHaveBeenCalledWith({ view: 'day', date: '2026-11-20' });
    expect(document.querySelector('.mcal-sheet')!.classList.contains('show')).toBe(false);
    vi.advanceTimersByTime(400);
    expect(document.querySelector('.mcal-sheet')).toBeNull();
    expect(document.querySelector('.mcal-scrim')).toBeNull();
  });

  it('头部 ‹ › 步进换月', () => {
    openDayPicker('2026-11-15');
    document
      .querySelector<HTMLButtonElement>('.mcal-sheet .mcal-nav[data-step="1"]')!
      .click();
    expect(document.querySelector('.mcal-title')!.textContent).toBe('2026年12月');
    expect(document.querySelectorAll('.mcal-day')).toHaveLength(31);
    for (let i = 0; i < 12; i++)
      document
        .querySelector<HTMLButtonElement>('.mcal-sheet .mcal-nav[data-step="-1"]')!
        .click();
    expect(document.querySelector('.mcal-title')!.textContent).toBe('2025年12月');
  });

  it('scrim 点击与 Esc 关闭', () => {
    openDayPicker('2026-11-15');
    document.querySelector('.mcal-scrim')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    vi.advanceTimersByTime(400);
    expect(document.querySelector('.mcal-sheet')).toBeNull();

    openDayPicker('2026-11-15');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.mcal-sheet')!.classList.contains('show')).toBe(false);
    vi.advanceTimersByTime(400);
    expect(document.querySelector('.mcal-sheet')).toBeNull();
  });
});

describe('openMonthPicker', () => {
  it('渲染 12 月宫格、当前月高亮；点月 → router.go({view:month,date})', () => {
    openMonthPicker('2026-11');
    const sheet = document.querySelector<HTMLElement>('.mcal-sheet');
    expect(sheet!.querySelector('.mcal-title')!.textContent).toBe('2026');
    const mons = sheet!.querySelectorAll<HTMLButtonElement>('.mcal-mon');
    expect(mons).toHaveLength(12);
    expect(sheet!.querySelector('.mcal-mon.sel')!.dataset.month).toBe('2026-11');
    sheet!.querySelector<HTMLButtonElement>('.mcal-mon[data-month="2026-03"]')!.click();
    expect(router.go).toHaveBeenCalledWith({ view: 'month', date: '2026-03' });
    vi.advanceTimersByTime(400);
    expect(document.querySelector('.mcal-sheet')).toBeNull();
  });

  it('年步进 ‹ 2025 ›', () => {
    openMonthPicker('2026-11');
    document.querySelector<HTMLButtonElement>('.mcal-nav[data-step="-1"]')!.click();
    expect(document.querySelector('.mcal-title')!.textContent).toBe('2025');
    expect(document.querySelector('.mcal-mon.sel')).toBeNull();
  });
});
