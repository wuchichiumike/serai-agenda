/**
 * This Year 视图（prototype views.review 原样迁移）。
 * 三个计数取自 YearView.stats，只读；点击跳到来源页；tooltip 显示 cityList（docs/06 §6）。
 */

import type { Route } from '../router.js';
import * as store from '../store.js';
import { diamonds, esc } from '../ui/widgets.js';

export async function render(route: Route): Promise<string> {
  const y = Number(
    route.date ?? store.me()?.today.slice(0, 4) ?? String(new Date().getFullYear()),
  );
  const Y = await store.year(y);
  const st = Y.stats;
  const scope = `year:${y}`;
  const b = (field: string): string => `year:${y}:${field}`;
  const counter = (
    n: number,
    cap: string,
    unit: string,
    from: string,
    tip: string,
  ): string => `<div class="sheet counter auto" data-act="goto-view" data-view="${from}" title="${esc(tip)}">
    <div class="num">${n}</div><div class="cap">${cap} · ${unit}</div><div class="src">自动统计 · 来自${from === 'yearly' ? '旅行清单' : from === 'cards' ? (unit === '本' ? '阅读卡' : '电影卡') : ''} ›</div></div>`;
  return `
  <div class="date-big" style="margin-bottom:16px"><span class="label">THIS YEAR</span>${y}</div>
  <div class="stack">
    <div class="sheet"><div class="sheet-title">给今年的一句话</div>
      <textarea class="free lined" rows="3" data-bind="${b('sentence')}" data-scope="${scope}">${esc(Y.sentence)}</textarea></div>
    <div class="counters">
      ${counter(st.books, '书本阅读', '本', 'cards', '阅读卡中填写了书名的条目')}
      ${counter(st.cities, '走过城市', '个', 'yearly', st.cityList.join('、') || '旅行清单中已勾选的城市（去重）')}
      ${counter(st.movies, '观看电影', '部', 'cards', '电影卡中填写了片名的条目')}
    </div>
    <div class="sheet"><div class="sheet-title">难忘的瞬间 ${diamonds(b('momentsRate'), Y.momentsRate, scope)}</div>
      <textarea class="free" style="min-height:280px" data-bind="${b('moments')}" data-scope="${scope}">${esc(Y.moments)}</textarea></div>
  </div>
  <div class="quote">写一本属于自己的书，我是作者，也是读者</div>`;
}

/** 手机版（Phone browsing views.review）：单列 + 计数卡跳来源页 */
export async function renderMobile(route: Route): Promise<string> {
  const y = Number(
    route.date ?? store.me()?.today.slice(0, 4) ?? String(new Date().getFullYear()),
  );
  const Y = await store.year(y);
  const st = Y.stats;
  const scope = `year:${y}`;
  const b = (field: string): string => `year:${y}:${field}`;
  const counter = (
    n: number,
    cap: string,
    unit: string,
    from: string,
    tab: string,
    src: string,
  ): string => `<button class="sheet counter auto" data-act="goto-view" data-view="${from}" data-tab="${tab}" title="${esc(src)}">
    <div class="num">${n}</div><div class="cap">${cap} · ${unit}</div><div class="src">${src} ›</div></button>`;
  return `
  <div class="head-row"><div class="date-big"><span class="label">THIS YEAR</span>${y}</div></div>
  <div class="sheet"><div class="sheet-title">给今年的一句话</div>
    <textarea class="free lined" rows="2" data-bind="${b('sentence')}" data-scope="${scope}">${esc(Y.sentence)}</textarea></div>
  <div class="counters">
    ${counter(st.books, '书本阅读', '本', 'cards', '0', '阅读卡')}
    ${counter(st.cities, '走过城市', '个', 'yearly', '', '旅行清单')}
    ${counter(st.movies, '观看电影', '部', 'cards', '1', '电影卡')}
  </div>
  <div class="muted" style="text-align:center">${st.cityList.length ? esc(st.cityList.join(' · ')) : '计数自动统计，不可手动修改'}</div>
  <div class="sheet"><div class="sheet-title">难忘的瞬间 ${diamonds(b('momentsRate'), Y.momentsRate, scope)}</div>
    <textarea class="free" style="min-height:220px" data-bind="${b('moments')}" data-scope="${scope}">${esc(Y.moments)}</textarea></div>
  <div class="quote">写一本属于自己的书<br>我是作者，也是读者</div>`;
}
