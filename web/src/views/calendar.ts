/**
 * 三年年历（prototype views.calendar 原样迁移；只请求一次 marks()，
 * 范围 2026-01-01 — 2028-12-31，docs/06 §6）。
 */

import {
  daysInMonth,
  formatYmd,
  weekdaySundayFirst,
} from '@serai-agenda/shared/dates';
import { CALENDAR_YEARS } from '@serai-agenda/shared/limits';
import type { Route } from '../router.js';
import * as store from '../store.js';
import { MONTH_EN, WD_CN, range } from '../ui/widgets.js';

export async function render(_route: Route): Promise<string> {
  const marks = await store.marks();
  const today = store.me()?.today ?? '';
  return CALENDAR_YEARS.map((y) => {
    const yy = String(y);
    return `
    <div class="year-block"><div class="year-label">${yy}</div>
      <div class="months12">${range(12)
        .map((m) => {
          const off = weekdaySundayFirst(y, m + 1, 1);
          const n = daysInMonth(y, m + 1);
          return `<div class="mini"><div class="mini-t" data-act="goto-month" data-date="${formatYmd(y, m + 1, 1)}">${m + 1}月<span>${MONTH_EN[m]}</span></div>
          <div class="mini-g">${WD_CN.map((w) => `<span class="w">${w}</span>`).join('')}${'<span></span>'.repeat(off)}${range(n)
            .map((i) => {
              const k = formatYmd(y, m + 1, i + 1);
              return `<span class="d ${marks.has(k) ? 'has' : ''} ${k === today ? 'today' : ''}" data-act="goto-day" data-date="${k}">${i + 1}</span>`;
            })
            .join('')}</div></div>`;
        })
        .join('')}</div></div>`;
  }).join('');
}
