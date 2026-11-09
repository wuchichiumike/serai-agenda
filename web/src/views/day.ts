/**
 * 日视图（prototype views.day 原样迁移；数据源 store，写入 Op）。
 * 当前小时高亮按 me.tz 计算（docs/06 §6）。
 */

import { addDays, parseYmd, weekdaySundayFirst } from '@serai-agenda/shared/dates';
import type { DayBrief } from '@serai-agenda/shared/views';
import type { Route } from '../router.js';
import * as store from '../store.js';
import { MOODS, MOOD_CN, WEATHER, WEATHER_CN } from '../ui/icons.js';
import { dots, mobileUi, relName } from '../ui/mobile.js';
import { HOURS, WD_CN, esc, iconRow, pad, range, weekdays } from '../ui/widgets.js';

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
  if (!p) return '<div class="sheet muted">日期非法</div>';
  const dow = weekdaySundayFirst(p.year, p.month, p.day);
  const me = store.me();
  const isToday = me ? date === me.today : false;
  const nowH = store.nowHour();
  const b = (field: string): string => `day:${date}:${field}`;
  const scope = `day:${date}`;
  const briefs = new Map<string, DayBrief>(week.map((x) => [x.date, x]));

  return `
  <div class="day-head">
    <div class="date-big"><span class="label">DATE</span>${p.year}.${pad(p.month)}.${pad(p.day)}</div>
    <div style="display:flex;flex-direction:column;gap:10px;align-items:flex-end">
      ${weekdays(dow)}
      ${iconRow(b('mood'), d.mood ?? -1, MOODS, MOOD_CN, scope)}
      ${iconRow(b('weather'), d.weather ?? -1, WEATHER, WEATHER_CN, scope)}
    </div>
  </div>
  <div class="day-grid">
    <div class="sheet">
      <div class="sheet-title">时间轴 <span class="muted">5 — 24 · 点击即可填写</span></div>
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
        <div class="sheet-title"><span></span><span class="muted">方格区</span></div>
        <textarea class="free gridpaper gridbox" data-bind="${b('grid')}" data-scope="${scope}" placeholder="自由书写…">${esc(d.grid)}</textarea>
      </div>
      <div class="sheet">
        <div class="sheet-title">今日小结</div>
        <textarea class="free lined" rows="5" data-bind="${b('summary')}" data-scope="${scope}" placeholder="今天过得怎么样？">${esc(d.summary)}</textarea>
      </div>
      <div class="sheet">
        <div class="sheet-title">本周 <span class="muted">点击切换日期</span></div>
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
  if (!p) return '<div class="sheet muted">日期非法</div>';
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
    <div class="date-big"><span class="label">DATE</span>${pad(p.month)}.${pad(p.day)}</div>
    <div class="rel"><b>${rel || `周${WD_CN[dow]}`}</b>${rel ? `周${WD_CN[dow]} · ` : ''}${p.year}</div>
  </div>
  <div class="week">${range(7)
    .map((i) => {
      const k = addDays(sun, i) ?? sun;
      const x = parseYmd(k);
      const n = briefs.get(k)?.slots.length ?? 0;
      return `<button data-act="goto-day" data-date="${k}" class="${k === date ? 'cur' : ''} ${k === today ? 'today' : ''}">
      <span class="w">${WD_CN[i]}</span><b>${x?.day ?? ''}</b>${dots(n)}</button>`;
    })
    .join('')}</div>
  <div class="sheet moodbar">
    <div class="row"><span>心情</span>${iconRow(b('mood'), d.mood ?? -1, MOODS, MOOD_CN, scope)}</div>
    <div class="row"><span>天气</span>${iconRow(b('weather'), d.weather ?? -1, WEATHER, WEATHER_CN, scope)}</div>
  </div>
  <div class="sheet">
    <div class="sheet-title">时间轴
      <span class="seg"><button data-act="day-compact" data-v="0" class="${mobileUi.dayCompact ? '' : 'on'}">全部</button><button data-act="day-compact" data-v="1" class="${mobileUi.dayCompact ? 'on' : ''}">已填</button></span>
    </div>
    <div class="hours">${hours
      .map(
        (h) => `
      <div class="hour ${d.slots[String(h)] ? 'filled' : ''} ${isToday && nowH === h ? 'now' : ''}" data-hour="${h}">
        <span class="h">${h}</span>
        <input value="${esc(d.slots[String(h)] ?? '')}" data-bind="slot:${date}:${h}" data-scope="${scope}" enterkeyhint="next" autocomplete="off">
      </div>`,
      )
      .join('') || '<div class="empty">这一天还没有安排 · 切到「全部」填写，或问问 ✦ 助手</div>'}
    </div>
  </div>
  <div class="sheet">
    <div class="sheet-title"><span></span><span class="muted">方格区</span></div>
    <textarea class="free gridpaper gridbox" data-bind="${b('grid')}" data-scope="${scope}" placeholder="自由书写…">${esc(d.grid)}</textarea>
  </div>
  <div class="sheet">
    <div class="sheet-title">今日小结</div>
    <textarea class="free lined" rows="4" data-bind="${b('summary')}" data-scope="${scope}" placeholder="今天过得怎么样？">${esc(d.summary)}</textarea>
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
      <span class="muted">${WD_CN[i]}</span><b>${day?.day ?? ''}</b><span style="font-size:10px;color:var(--accent)">${n ? '•'.repeat(Math.min(n, 4)) : '&nbsp;'}</span></button>`;
    })
    .join('')}</div>`;
}
