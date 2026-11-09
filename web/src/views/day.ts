/**
 * 日视图（prototype views.day 原样迁移；数据源 store，写入 Op）。
 * 当前小时高亮按 me.tz 计算（docs/06 §6）。
 */

import { addDays, parseYmd, weekdaySundayFirst } from '@serai-agenda/shared/dates';
import type { DayBrief } from '@serai-agenda/shared/views';
import type { Route } from '../router.js';
import * as store from '../store.js';
import { t, wdAt } from '../i18n/index.js';
import { MOODS, moodNames, WEATHER, weatherNames } from '../ui/icons.js';
import { dots, mobileUi, relName } from '../ui/mobile.js';
import { HOURS, esc, iconRow, pad, range, weekdays } from '../ui/widgets.js';

const wd = (i: number): string => t('day.weekdayShort', { wd: wdAt(i) });

function weekSundayStart(date: string): string {
  const p = parseYmd(date);
  if (!p) return date;
  const dow = weekdaySundayFirst(p.year, p.month, p.day);
  return addDays(date, -dow) ?? date;
}

export async function render(route: Route): Promise<string> {
  const date = route.date ?? store.me()?.today ?? '';
  const sun = weekSundayStart(date);
  const sat = addDays(sun, 6) ?? sun;
  const [d, week] = await Promise.all([
    store.day(date),
    store.days(sun, sat),
  ] as const);
  const p = parseYmd(date);
  if (!p) return `<div class="sheet muted">${t('common.invalidDate')}</div>`;
  const dow = weekdaySundayFirst(p.year, p.month, p.day);
  const me = store.me();
  const isToday = me ? date === me.today : false;
  const nowH = store.nowHour();
  const b = (field: string): string => `day:${date}:${field}`;
  const scope = `day:${date}`;
  const briefs = new Map<string, DayBrief>(week.map((x) => [x.date, x]));

  return `
  <div class="day-head">
    <div class="date-big"><span class="label">${t('day.dateLabel')}</span>${p.year}.${pad(p.month)}.${pad(p.day)}</div>
    <div style="display:flex;flex-direction:column;gap:10px;align-items:flex-end">
      ${weekdays(dow)}
      ${iconRow(b('mood'), d.mood ?? -1, MOODS, moodNames(), scope)}
      ${iconRow(b('weather'), d.weather ?? -1, WEATHER, weatherNames(), scope)}
    </div>
  </div>
  <div class="day-grid">
    <div class="sheet">
      <div class="sheet-title">${t('day.timeline')} <span class="muted">${t('day.timelineHint')}</span></div>
      <div class="hours">${HOURS.map(
        (h) => `
        <div class="hour ${d.slots[String(h)] ? 'filled' : ''} ${isToday && nowH === h ? 'now' : ''}" data-hour="${h}">
          <span class="h">${h}</span>
          <input value="${esc(d.slots[String(h)] ?? '')}" data-bind="slot:${date}:${h}" data-scope="${scope}" placeholder="">
        </div>`,
      ).join('')}
      </div>
    </div>
    <div class="side-stack">
      <div class="sheet">
        <div class="sheet-title"><span></span><span class="muted">${t('day.gridNotes')}</span></div>
        <textarea class="free gridpaper gridbox" data-bind="${b('grid')}" data-scope="${scope}" placeholder="${t('day.gridPh')}">${esc(d.grid)}</textarea>
      </div>
      <div class="sheet">
        <div class="sheet-title">${t('day.summary')}</div>
        <textarea class="free lined" rows="5" data-bind="${b('summary')}" data-scope="${scope}" placeholder="${t('day.summaryPh')}">${esc(d.summary)}</textarea>
      </div>
      <div class="sheet">
        <div class="sheet-title">${t('day.week')} <span class="muted">${t('day.weekHint')}</span></div>
        ${weekStrip(sun, date, briefs)}
      </div>
    </div>
  </div>`;
}

/** 手机版（Phone browsing views.day）：单列紧凑时间轴 + 周条 + 心情/天气条 */
export async function renderMobile(route: Route): Promise<string> {
  const date = route.date ?? store.me()?.today ?? '';
  const sun = weekSundayStart(date);
  const sat = addDays(sun, 6) ?? sun;
  const [d, week] = await Promise.all([store.day(date), store.days(sun, sat)] as const);
  const p = parseYmd(date);
  if (!p) return `<div class="sheet muted">${t('common.invalidDate')}</div>`;
  const dow = weekdaySundayFirst(p.year, p.month, p.day);
  const me = store.me();
  const today = me?.today ?? '';
  const isToday = date === today;
  const nowH = store.nowHour();
  const b = (field: string): string => `day:${date}:${field}`;
  const scope = `day:${date}`;
  const briefs = new Map<string, DayBrief>(week.map((x) => [x.date, x]));
  const rel = relName(date);
  const hours = mobileUi.dayCompact ? HOURS.filter((h) => d.slots[String(h)]) : HOURS;

  return `
  <div class="day-head">
    <div class="date-big"><span class="label">${t('day.dateLabel')}</span>${pad(p.month)}.${pad(p.day)}</div>
    <div class="rel"><b>${rel || wd(dow)}</b>${rel ? `${wd(dow)} · ` : ''}${p.year}</div>
  </div>
  <div class="week">${range(7)
    .map((i) => {
      const k = addDays(sun, i) ?? sun;
      const x = parseYmd(k);
      const n = briefs.get(k)?.slots.length ?? 0;
      return `<button data-act="goto-day" data-date="${k}" class="${k === date ? 'cur' : ''} ${k === today ? 'today' : ''}">
      <span class="w">${wdAt(i)}</span><b>${x?.day ?? ''}</b>${dots(n)}</button>`;
    })
    .join('')}</div>
  <div class="sheet moodbar">
    <div class="row"><span>${t('day.mood')}</span>${iconRow(b('mood'), d.mood ?? -1, MOODS, moodNames(), scope)}</div>
    <div class="row"><span>${t('day.weather')}</span>${iconRow(b('weather'), d.weather ?? -1, WEATHER, weatherNames(), scope)}</div>
  </div>
  <div class="sheet">
    <div class="sheet-title">${t('day.timeline')}
      <span class="seg"><button data-act="day-compact" data-v="0" class="${mobileUi.dayCompact ? '' : 'on'}">${t('day.all')}</button><button data-act="day-compact" data-v="1" class="${mobileUi.dayCompact ? 'on' : ''}">${t('day.filled')}</button></span>
    </div>
    <div class="hours">${hours
      .map(
        (h) => `
      <div class="hour ${d.slots[String(h)] ? 'filled' : ''} ${isToday && nowH === h ? 'now' : ''}" data-hour="${h}">
        <span class="h">${h}</span>
        <input value="${esc(d.slots[String(h)] ?? '')}" data-bind="slot:${date}:${h}" data-scope="${scope}" enterkeyhint="next" autocomplete="off">
      </div>`,
      )
      .join('') || `<div class="empty">${t('day.emptyMobile')}</div>`}
    </div>
  </div>
  <div class="sheet">
    <div class="sheet-title"><span></span><span class="muted">${t('day.gridNotes')}</span></div>
    <textarea class="free gridpaper gridbox" data-bind="${b('grid')}" data-scope="${scope}" placeholder="${t('day.gridPh')}">${esc(d.grid)}</textarea>
  </div>
  <div class="sheet">
    <div class="sheet-title">${t('day.summary')}</div>
    <textarea class="free lined" rows="4" data-bind="${b('summary')}" data-scope="${scope}" placeholder="${t('day.summaryPh')}">${esc(d.summary)}</textarea>
  </div>`;
}

function weekStrip(
  sun: string,
  current: string,
  briefs: Map<string, DayBrief>,
): string {
  return `<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:6px">${range(7)
    .map((i) => {
      const k = addDays(sun, i) ?? sun;
      const n = briefs.get(k)?.slots.length ?? 0;
      const day = parseYmd(k);
      const cur = k === current;
      return `<button data-act="goto-day" data-date="${k}" class="ghost" style="padding:8px 0;display:flex;flex-direction:column;align-items:center;gap:2px;${cur ? 'border-color:var(--ink);' : ''}">
      <span class="muted">${wdAt(i)}</span><b>${day?.day ?? ''}</b><span style="font-size:10px;color:var(--accent)">${n ? '•'.repeat(Math.min(n, 4)) : '&nbsp;'}</span></button>`;
    })
    .join('')}</div>`;
}
