/**
 * This Year 视图（prototype views.review 原样迁移）。
 * 三个计数取自 YearView.stats，只读；点击跳到来源页；tooltip 显示 cityList（docs/06 §6）。
 */

import type { Route } from '../router.js';
import * as store from '../store.js';
import { t } from '../i18n/index.js';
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
    auto: string,
  ): string => `<div class="sheet counter auto" data-act="goto-view" data-view="${from}" title="${esc(tip)}">
    <div class="num">${n}</div><div class="cap">${cap} · ${unit}</div><div class="src">${auto}</div></div>`;
  return `
  <div class="date-big" style="margin-bottom:16px"><span class="label">${t('review.thisYearLabel')}</span>${y}</div>
  <div class="stack">
    <div class="sheet"><div class="sheet-title">${t('review.quote')}</div>
      <textarea class="free lined" rows="3" data-bind="${b('sentence')}" data-scope="${scope}">${esc(Y.sentence)}</textarea></div>
    <div class="counters">
      ${counter(st.books, t('review.booksRead'), t('review.unitBook'), 'cards', t('review.tipBooks'), t('review.autoFromBooks'))}
      ${counter(st.cities, t('review.citiesWalked'), t('review.unitCity'), 'yearly', st.cityList.join(t('common.listSep')) || t('review.tipCities'), t('review.autoFromTravel'))}
      ${counter(st.movies, t('review.moviesWatched'), t('review.unitMovie'), 'cards', t('review.tipMovies'), t('review.autoFromMovies'))}
    </div>
    <div class="sheet"><div class="sheet-title">${t('review.moments')} ${diamonds(b('momentsRate'), Y.momentsRate, scope)}</div>
      <textarea class="free" style="min-height:280px" data-bind="${b('moments')}" data-scope="${scope}">${esc(Y.moments)}</textarea>
      <button class="add-row" data-act="add-moment">${t('review.addMoment')}</button></div>
  </div>
  <div class="quote">${t('review.sign1')}</div>`;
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
  <div class="head-row"><div class="date-big"><span class="label">${t('review.thisYearLabel')}</span>${y}</div></div>
  <div class="sheet"><div class="sheet-title">${t('review.quote')}</div>
    <textarea class="free lined" rows="2" data-bind="${b('sentence')}" data-scope="${scope}">${esc(Y.sentence)}</textarea></div>
  <div class="counters">
    ${counter(st.books, t('review.booksRead'), t('review.unitBook'), 'cards', '0', t('review.srcBooks'))}
    ${counter(st.cities, t('review.citiesWalked'), t('review.unitCity'), 'yearly', '', t('review.srcTravel'))}
    ${counter(st.movies, t('review.moviesWatched'), t('review.unitMovie'), 'cards', '1', t('review.srcMovies'))}
  </div>
  <div class="muted" style="text-align:center">${st.cityList.length ? esc(st.cityList.join(' · ')) : t('review.autoNote')}</div>
  <div class="sheet"><div class="sheet-title">${t('review.moments')} ${diamonds(b('momentsRate'), Y.momentsRate, scope)}</div>
    <textarea class="free" style="min-height:220px" data-bind="${b('moments')}" data-scope="${scope}">${esc(Y.moments)}</textarea>
    <button class="add-row" data-act="add-moment">${t('review.addMoment')}</button></div>
  <div class="quote">${t('review.sign2a')}<br>${t('review.sign2b')}</div>`;
}
