/**
 * 月视图（prototype views.month 原样迁移）。
 * MonthView.days 已覆盖 42 格网格（周日起始），不需要再单独请求（docs/06 §6）。
 */

import {
  daysInMonth,
  monthGridRange,
  parseYmd,
  parseYm,
  weekdaySundayFirst,
} from '@serai-agenda/shared/dates';
import type { DayBrief, Habit, MonthView } from '@serai-agenda/shared/views';
import type { Route } from '../router.js';
import * as store from '../store.js';
import { GHOST_MIN, ghostId, withGhosts } from '../ghost.js';
import { dots, mobileUi, relName } from '../ui/mobile.js';
import {
  MONTH_EN,
  WD_CN,
  esc,
  diamonds,
  listRows,
  type ListRow,
} from '../ui/widgets.js';

/** 月格/周条下方小圆点（手机版），与 DayBrief.slots 条数一致 */
function todoRows(m: MonthView, mk: string): ListRow[] {
  let gslot = m.todos.length;
  const base: ListRow[] = m.todos.map((t) => ({
    id: t.id,
    text: t.text,
    done: t.done,
  }));
  return withGhosts<ListRow>(base, GHOST_MIN.todo, () => {
    const slot = gslot++;
    const key = `todo:${mk}`;
    return {
      id: ghostId(key, slot),
      text: '',
      done: false,
      ghost: true,
      gkey: key,
      gslot: slot,
    };
  });
}

/** 路由日期归一化：月视图接受 YYYY-MM 与 YYYY-MM-DD（年历 goto-month 传整日期），统一取前 7 位 */
export function monthKeyOf(route: Route, today: string): string {
  const raw = route.date ?? (today ? today.slice(0, 7) : '');
  return raw.slice(0, 7);
}

export async function render(route: Route): Promise<string> {
  const today = store.me()?.today ?? '';
  const mk = monthKeyOf(route, today);
  const p = parseYm(mk);
  if (!p) return '<div class="sheet muted">月份非法</div>';
  const m = await store.month(mk);
  const grid = monthGridRange(mk);
  const cells = grid?.cells ?? [];
  const briefs = new Map<string, DayBrief>(m.days.map((x) => [x.date, x]));
  const b = (field: string): string => `month:${mk}:${field}`;
  const scope = `month:${mk}`;
  const dim = daysInMonth(p.year, p.month);

  const cellHtml = cells
    .map((k) => {
      const x = parseYmd(k);
      if (!x) return '';
      const out = x.month !== p.month;
      const brief = briefs.get(k);
      const evs = brief?.slots ?? [];
      return `<div class="mcell ${out ? 'out' : ''} ${k === today ? 'today' : ''}" data-act="goto-day" data-date="${k}">
      <span class="dnum">${x.day}</span>
      ${evs.slice(0, 3).map(([h, v]) => `<div class="ev">${h} ${esc(v)}</div>`).join('')}
      ${evs.length > 3 ? `<div class="more">+${evs.length - 3}</div>` : ''}
    </div>`;
    })
    .join('');

  const habit = (hb: Habit, i: 0 | 1): string => `
    <div class="sheet" data-dim="${dim}">
      <div class="sheet-title" style="justify-content:flex-start"><span>Habit:</span><input class="habit-name" value="${esc(hb.name)}" data-bind="habit:${mk}:${i}:name" data-scope="${scope}" placeholder="习惯名称"></div>
      <div class="habit-dots">${Array.from({ length: dim }, (_, n) => n + 1)
        .map(
          (n) =>
            `<button class="${hb.checked.includes(n) ? 'on' : ''}" data-act="habit" data-bind="habit-check:${mk}:${i}:${n}" data-scope="${scope}" data-v="${n}">${n}</button>`,
        )
        .join('')}</div>
      <div class="muted habit-count" style="margin-top:8px">已打卡 ${hb.checked.length} / ${dim} 天</div>
    </div>`;

  const todos = todoRows(m, mk);

  return `
  <div class="month-wrap">
    <div>
      <div class="month-grid">${WD_CN.map((w) => `<div class="wd">星期${w}</div>`).join('')}${cellHtml}</div>
      <div class="habits">${m.habits.map((h, i) => habit(h, i as 0 | 1)).join('')}</div>
    </div>
    <div class="side-stack">
      <div class="sheet">
        <div class="sheet-title">Year: ${p.year} &nbsp; Month: ${p.month}</div>
        <div class="muted">${MONTH_EN[p.month - 1]}</div>
      </div>
      <div class="sheet gridpaper" style="background-color:var(--card)">
        <div class="sheet-title">TO DO LIST</div>
        ${listRows('todo', todos, { tpl: 'todo', ctx: mk, scope })}
      </div>
      <div class="sheet">
        <div class="sheet-title">碎银几两 ${diamonds(b('rate'), m.rate, scope)}</div>
        <div class="money">
          <label>总收入<input value="${esc(m.money.income)}" data-bind="${b('income')}" data-scope="${scope}"></label>
          <label>月结余<input value="${esc(m.money.balance)}" data-bind="${b('balance')}" data-scope="${scope}"></label>
          <label>总支出<input value="${esc(m.money.expense)}" data-bind="${b('expense')}" data-scope="${scope}"></label>
          <label>总存款<input value="${esc(m.money.saving)}" data-bind="${b('saving')}" data-scope="${scope}"></label>
        </div>
      </div>
    </div>
  </div>`;
}

/** 手机版（Phone browsing views.month）：小月历 + 选中日安排 + TO DO + Habit 圆点 + 收支 */
export async function renderMobile(route: Route): Promise<string> {
  const today = store.me()?.today ?? '';
  const mk = monthKeyOf(route, today);
  const p = parseYm(mk);
  if (!p) return '<div class="sheet muted">月份非法</div>';
  const m = await store.month(mk);
  const grid = monthGridRange(mk);
  const cells = grid?.cells ?? [];
  const briefs = new Map<string, DayBrief>(m.days.map((x) => [x.date, x]));
  const b = (field: string): string => `month:${mk}:${field}`;
  const scope = `month:${mk}`;
  const dim = daysInMonth(p.year, p.month);
  const sel =
    mobileUi.monthSel && mobileUi.monthSel.startsWith(mk)
      ? mobileUi.monthSel
      : today.startsWith(mk)
        ? today
        : `${mk}-01`;

  const cellHtml = cells
    .map((k) => {
      const x = parseYmd(k);
      if (!x) return '';
      const out = x.month !== p.month;
      const n = briefs.get(k)?.slots.length ?? 0;
      return `<button class="mcell ${out ? 'out' : ''} ${k === today ? 'today' : ''} ${k === sel ? 'sel' : ''}" data-act="month-sel" data-date="${k}">
      <span class="n">${x.day}</span>${dots(n)}</button>`;
    })
    .join('');

  const evs = [...(briefs.get(sel)?.slots ?? [])].sort((a, z) => a[0] - z[0]);
  const sd = parseYmd(sel);
  const selHead = sd
    ? `${sd.month}月${sd.day}日 周${WD_CN[weekdaySundayFirst(sd.year, sd.month, sd.day)]}`
    : '';
  const rel = relName(sel);
  const todayN = today.startsWith(mk) ? Number(today.slice(8, 10)) : -1;

  const habit = (hb: Habit, i: 0 | 1): string => `
    <div class="sheet" data-dim="${dim}">
      <div class="habit-head"><span class="sheet-title" style="margin:0">Habit</span><input class="habit-name" value="${esc(hb.name)}" data-bind="habit:${mk}:${i}:name" data-scope="${scope}" placeholder="习惯名称"><span class="muted habit-count">${hb.checked.length}/${dim}</span></div>
      <div class="habit-dots">${Array.from({ length: dim }, (_, n) => n + 1)
        .map(
          (n) =>
            `<button class="${hb.checked.includes(n) ? 'on' : ''} ${n === todayN ? 'today' : ''}" data-act="habit" data-bind="habit-check:${mk}:${i}:${n}" data-scope="${scope}" data-v="${n}">${n}</button>`,
        )
        .join('')}</div>
      <div class="progress"><i style="width:${Math.round((hb.checked.length / dim) * 100)}%"></i></div>
    </div>`;

  const todoDone = m.todos.filter((t) => t.done).length;
  return `
  <div class="sheet">
    <div class="sheet-title">${MONTH_EN[p.month - 1]} <span class="muted">${p.year} · 点日期看安排</span></div>
    <div class="mgrid">${WD_CN.map((w) => `<div class="wd">${w}</div>`).join('')}${cellHtml}</div>
    <div class="agenda">
      <div class="agenda-h"><b>${selHead}${rel ? ` <span class="muted">${rel}</span>` : ''}</b>
        <button class="link" data-act="goto-day" data-date="${sel}">打开日计划 ›</button></div>
      ${
        evs.length
          ? evs.map(([h, v]) => `<div class="ev"><span class="t">${h}:00</span><span>${esc(v)}</span></div>`).join('')
          : '<div class="muted" style="padding:6px 0">没有安排</div>'
      }
    </div>
  </div>
  <div class="sheet gridpaper" style="background-color:var(--card)">
    <div class="sheet-title">TO DO LIST <span class="muted">${todoDone}/${m.todos.length}</span></div>
    ${listRows('todo', todoRows(m, mk), { tpl: 'todo', ctx: mk, scope })}
  </div>
  ${m.habits.map((h, i) => habit(h, i as 0 | 1)).join('')}
  <div class="sheet">
    <div class="sheet-title">碎银几两 ${diamonds(b('rate'), m.rate, scope)}</div>
    <div class="money">
      <label>总收入<input inputmode="decimal" value="${esc(m.money.income)}" data-bind="${b('income')}" data-scope="${scope}"></label>
      <label>月结余<input inputmode="decimal" value="${esc(m.money.balance)}" data-bind="${b('balance')}" data-scope="${scope}"></label>
      <label>总支出<input inputmode="decimal" value="${esc(m.money.expense)}" data-bind="${b('expense')}" data-scope="${scope}"></label>
      <label>总存款<input inputmode="decimal" value="${esc(m.money.saving)}" data-bind="${b('saving')}" data-scope="${scope}"></label>
    </div>
  </div>`;
}
