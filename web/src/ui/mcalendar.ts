/**
 * 手机版自定义日期/月份选择器（取代 iOS 原生 input type=date 滚轮弹层）。
 * 视觉语言复用 .sheet-pop / .scrim / .grabber（styles.css 移动端门控段 .mcal-*）。
 * 网格构建为纯函数导出（buildDayGrid / buildMonthGrid）供单测；
 * 日期工具全部走 @serai-agenda/shared/dates 现有导出。
 */

import {
  daysInMonth,
  formatYmd,
  parseYmd,
  weekdaySundayFirst,
} from '@serai-agenda/shared/dates';
import { monthAt, t, weekdaysCur } from '../i18n/index.js';
import * as router from '../router.js';
import * as store from '../store.js';
import { esc } from './widgets.js';

/** 日视图 6×7 网格（周日起始）：月内日期为 'YYYY-MM-DD'，前后空位为 null */
export function buildDayGrid(y: number, m: number): (string | null)[] {
  const lead = weekdaySundayFirst(y, m, 1);
  const cells: (string | null)[] = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  const dim = daysInMonth(y, m);
  for (let d = 1; d <= dim; d++) cells.push(formatYmd(y, m, d));
  while (cells.length < 42) cells.push(null);
  return cells;
}

/** 月份宫格：12 个 'YYYY-MM' */
export function buildMonthGrid(y: number): string[] {
  return Array.from({ length: 12 }, (_, i) => formatYmd(y, i + 1, 1).slice(0, 7));
}

/* —— sheet 生命周期（同一时刻只开一个） —— */

interface OpenSheet {
  scrim: HTMLElement;
  sheet: HTMLElement;
  cleanup: () => void;
  timer: ReturnType<typeof setTimeout> | null;
}

let active: OpenSheet | null = null;

function todayYmdLocal(): string {
  return store.me()?.today ?? '';
}

type ReadyFn = (sheet: HTMLElement, close: () => void) => void;

function mountSheet(ariaLabel: string, bodyHtml: string, onReady: ReadyFn): void {
  closeSheet();
  const scrim = document.createElement('div');
  scrim.className = 'scrim mcal-scrim';
  const sheet = document.createElement('div');
  sheet.className = 'sheet-pop mcal-sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', ariaLabel);
  sheet.tabIndex = -1;
  sheet.innerHTML = `
    <div class="grabber"></div>
    <button class="mcal-x" type="button" aria-label="${t('common.close')}">✕</button>
    ${bodyHtml}`;
  document.body.appendChild(scrim);
  document.body.appendChild(sheet);

  const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const self: OpenSheet = { scrim, sheet, cleanup: () => {}, timer: null };

  const close = (): void => {
    if (active !== self) return;
    active = null;
    self.cleanup();
    scrim.classList.remove('show');
    sheet.classList.remove('show');
    self.timer = setTimeout(() => {
      scrim.remove();
      sheet.remove();
    }, 320);
    restore?.focus();
  };
  self.cleanup = () => {
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };
  document.addEventListener('keydown', onKey);
  scrim.addEventListener('click', close);
  sheet.querySelector('.mcal-x')?.addEventListener('click', close);

  /* grabber 下滑关闭（与 chat 抽屉同一手势参数） */
  const grab = sheet.querySelector<HTMLElement>('.grabber');
  if (grab) {
    let y0: number | null = null;
    let dy = 0;
    grab.addEventListener(
      'touchstart',
      (e) => {
        y0 = e.touches[0]?.clientY ?? null;
        dy = 0;
        if (y0 !== null) sheet.classList.add('dragging');
      },
      { passive: true },
    );
    grab.addEventListener(
      'touchmove',
      (e) => {
        if (y0 === null) return;
        dy = Math.max(0, (e.touches[0]?.clientY ?? y0) - y0);
        sheet.style.transform = `translate(-50%, ${dy}px)`;
      },
      { passive: true },
    );
    const end = (): void => {
      if (y0 === null) return;
      y0 = null;
      sheet.classList.remove('dragging');
      sheet.style.transform = '';
      if (dy > 90) close();
    };
    grab.addEventListener('touchend', end);
    grab.addEventListener('touchcancel', end);
  }

  active = self;
  onReady(sheet, close);
  requestAnimationFrame(() => {
    scrim.classList.add('show');
    sheet.classList.add('show');
  });
  sheet.focus();
}

function stepHead(title: string, ariaPrev: string, ariaNext: string): string {
  return `
    <div class="mcal-head">
      <button class="mcal-nav" type="button" data-step="-1" aria-label="${esc(ariaPrev)}">‹</button>
      <div class="mcal-title">${esc(title)}</div>
      <button class="mcal-nav" type="button" data-step="1" aria-label="${esc(ariaNext)}">›</button>
    </div>`;
}

/* —— 日期选择器 —— */

/**
 * 日期选择器。opts.onPick：传入时点日调用回调（不跳路由），并关闭 sheet
 * （[Project-v2 p3] 项目页日期字段复用；现有调用方零破坏）。
 */
export function openDayPicker(
  current: string,
  opts?: { onPick?: (d: string) => void },
): void {
  const p = parseYmd(current);
  if (!p) return;
  let viewY = p.year;
  let viewM = p.month;
  const today = todayYmdLocal();
  const sel = current;

  const gridHtml = (): string => {
    const cells = buildDayGrid(viewY, viewM);
    const wd = weekdaysCur().map((w) => `<span>${esc(w)}</span>`).join('');
    const days = cells
      .map((d) => {
        if (d === null) return '<span class="mcal-pad"></span>';
        const cls = d === sel ? ' sel' : d === today ? ' today' : '';
        return `<button class="mcal-day${cls}" type="button" data-date="${d}">${Number(d.slice(8, 10))}</button>`;
      })
      .join('');
    return `
      ${stepHead(t('picker.ymTitle', { y: viewY, m: viewM, mn: monthAt(viewM) }), t('picker.prevMonth'), t('picker.nextMonth'))}
      <div class="mcal-wd">${wd}</div>
      <div class="mcal-grid">${days}</div>`;
  };

  mountSheet(t('picker.dayTitle'), gridHtml(), (sheet, close) => {
    const rerender = (): void => {
      sheet.querySelectorAll('.mcal-head, .mcal-wd, .mcal-grid').forEach((el) => el.remove());
      sheet.querySelector('.mcal-x')?.insertAdjacentHTML('afterend', gridHtml());
    };
    sheet.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-step],[data-date]');
      if (!t) return;
      const date = t.dataset.date;
      if (date) {
        if (opts?.onPick) {
          opts.onPick(date);
          close();
          return;
        }
        router.go({ view: 'day', date });
        close();
        return;
      }
      const step = Number(t.dataset.step);
      if (!step) return;
      viewM += step;
      if (viewM < 1) {
        viewM = 12;
        viewY--;
      } else if (viewM > 12) {
        viewM = 1;
        viewY++;
      }
      rerender();
    });
  });
}

/* —— 月份选择器 —— */

export function openMonthPicker(current: string): void {
  const p = parseYmd(`${current}-01`);
  if (!p) return;
  let viewY = p.year;
  const todayMonth = todayYmdLocal().slice(0, 7);
  const sel = current;

  const gridHtml = (): string => {
    const months = buildMonthGrid(viewY);
    const cells = months
      .map((m) => {
        const cls = m === sel ? ' sel' : m === todayMonth ? ' today' : '';
        return `<button class="mcal-mon${cls}" type="button" data-month="${m}">${esc(monthAt(Number(m.slice(5, 7))))}</button>`;
      })
      .join('');
    return `
      ${stepHead(String(viewY), t('picker.prevYear'), t('picker.nextYear'))}
      <div class="mcal-months">${cells}</div>`;
  };

  mountSheet(t('picker.monthTitle'), gridHtml(), (sheet, close) => {
    const rerender = (): void => {
      sheet.querySelectorAll('.mcal-head, .mcal-months').forEach((el) => el.remove());
      sheet.querySelector('.mcal-x')?.insertAdjacentHTML('afterend', gridHtml());
    };
    sheet.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-step],[data-month]');
      if (!t) return;
      const month = t.dataset.month;
      if (month) {
        router.go({ view: 'month', date: month });
        close();
        return;
      }
      const step = Number(t.dataset.step);
      if (!step) return;
      viewY += step;
      rerender();
    });
  });
}

/** 关闭当前打开的选择器（断点切换等外部清理用） */
export function closeSheet(): void {
  if (!active) return;
  const self = active;
  active = null;
  self.cleanup();
  if (self.timer !== null) clearTimeout(self.timer);
  self.scrim.remove();
  self.sheet.remove();
}
