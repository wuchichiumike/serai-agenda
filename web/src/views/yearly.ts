/**
 * Yearly Plan 视图（prototype views.yearly 原样迁移；数据 YearView）。
 */

import type { ListItem } from '@serai-agenda/shared/views';
import type { Route } from '../router.js';
import * as store from '../store.js';
import { GHOST_MIN, ghostId, withGhosts } from '../ghost.js';
import {
  diamonds,
  esc,
  listRows,
  travelRows,
  type ListRow,
} from '../ui/widgets.js';

function rowsFor(
  items: ListItem[],
  listKey: 'wish' | 'travel' | 'shopping',
  year: number,
): ListRow[] {
  const key = `list:${year}:${listKey}`;
  const base: ListRow[] = items.map((x) => ({
    id: x.id,
    text: x.text,
    city: x.city,
    done: x.done,
  }));
  let slot = base.length;
  return withGhosts<ListRow>(base, GHOST_MIN[listKey], () => {
    const s = slot++;
    return {
      id: ghostId(key, s),
      text: '',
      city: '',
      done: false,
      ghost: true,
      gkey: key,
      gslot: s,
    };
  });
}

export async function render(route: Route): Promise<string> {
  const y = Number(route.date ?? store.me()?.today.slice(0, 4) ?? new Date().getFullYear());
  const Y = await store.year(y);
  const scope = `year:${y}`;
  const b = (field: string): string => `year:${y}:${field}`;
  return `
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
    <div class="date-big"><span class="label">YEARLY PLAN</span>${y}</div>${diamonds(b('planRate'), Y.planRate, scope)}
  </div>
  <div class="two-col">
    <div class="sheet"><div class="sheet-title">心愿清单 <span class="muted">${Y.stats.wishDone} / ${Y.stats.wishFilled} 已实现</span></div>
      ${listRows('list', rowsFor(Y.wish, 'wish', y), { tpl: 'wish', ctx: String(y), scope, ph: '今年想做成的事' })}</div>
    <div class="stack">
      <div class="sheet"><div class="sheet-title">旅行清单 <span class="muted">勾选 = 已去过</span></div>${travelRows(rowsFor(Y.travel, 'travel', y), { tpl: 'travel', ctx: String(y), scope })}</div>
      <div class="sheet"><div class="sheet-title">购物清单</div>${listRows('list', rowsFor(Y.shopping, 'shopping', y), { tpl: 'shopping', ctx: String(y), scope, ph: '想买的东西' })}</div>
    </div>
  </div>
  <div class="sheet dotgrid" style="margin-top:18px;background-color:var(--card)">
    <textarea class="free" style="min-height:160px" data-bind="${b('notes')}" data-scope="${scope}" placeholder="点阵区 · 随手记">${esc(Y.notes)}</textarea>
  </div>`;
}

/** 手机版（Phone browsing views.yearly）：单列 sheet 堆叠 */
export async function renderMobile(route: Route): Promise<string> {
  const y = Number(route.date ?? store.me()?.today.slice(0, 4) ?? new Date().getFullYear());
  const Y = await store.year(y);
  const scope = `year:${y}`;
  const b = (field: string): string => `year:${y}:${field}`;
  return `
  <div class="head-row"><div class="date-big"><span class="label">YEARLY PLAN</span>${y}</div>${diamonds(b('planRate'), Y.planRate, scope)}</div>
  <div class="sheet"><div class="sheet-title">心愿清单 <span class="muted">${Y.stats.wishDone} / ${Y.stats.wishFilled} 已实现</span></div>
    ${listRows('list', rowsFor(Y.wish, 'wish', y), { tpl: 'wish', ctx: String(y), scope, ph: '今年想做成的事' })}</div>
  <div class="sheet"><div class="sheet-title">旅行清单 <span class="muted">勾选 = 已去过</span></div>${travelRows(rowsFor(Y.travel, 'travel', y), { tpl: 'travel', ctx: String(y), scope })}</div>
  <div class="sheet"><div class="sheet-title">购物清单</div>${listRows('list', rowsFor(Y.shopping, 'shopping', y), { tpl: 'shopping', ctx: String(y), scope, ph: '想买的东西' })}</div>
  <div class="sheet dotgrid" style="background-color:var(--card)">
    <textarea class="free" style="min-height:140px" data-bind="${b('notes')}" data-scope="${scope}" placeholder="点阵区 · 随手记">${esc(Y.notes)}</textarea>
  </div>`;
}
