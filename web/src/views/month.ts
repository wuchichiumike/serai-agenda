/**
 * 月视图（prototype views.month 原样迁移）。
 * MonthView.days 已覆盖 42 格网格（周日起始），不需要再单独请求（docs/06 §6）。
 */

import {
  daysInMonth,
  monthGridRange,
  parseYmd,
  parseYm,
} from '@serai-agenda/shared/dates';
import type { DayBrief, Habit } from '@serai-agenda/shared/views';
import type { Route } from '../router.js';
import * as store from '../store.js';
import { GHOST_MIN, ghostId, withGhosts } from '../ghost.js';
import {
  MONTH_EN,
  WD_CN,
  esc,
  diamonds,
  listRows,
  type ListRow,
} from '../ui/widgets.js';

export async function render(route: Route): Promise<string> {
  const today = store.me()?.today ?? '';
  const mk = route.date ?? (today ? today.slice(0, 7) : '');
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

  let gslot = m.todos.length;
  const base: ListRow[] = m.todos.map((t) => ({
    id: t.id,
    text: t.text,
    done: t.done,
  }));
  const todos: ListRow[] = withGhosts<ListRow>(base, GHOST_MIN.todo, () => {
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
