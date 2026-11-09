/**
 * 阅读卡 / 电影卡视图（prototype views.cards 原样迁移；数据 YearView.readings/movies）。
 */

import type { Movie, Reading, YearView } from '@serai-agenda/shared/views';
import type { Route } from '../router.js';
import * as store from '../store.js';
import { GHOST_MIN, ghostId, withGhosts } from '../ghost.js';
import { mobileUi } from '../ui/mobile.js';
import { delBtn, diamonds, esc } from '../ui/widgets.js';

type CardRow = { id: string; ghost?: boolean; gkey?: string; gslot?: number };

function buildCardRows(C: YearView, y: number): { readings: (Reading & CardRow)[]; movies: (Movie & CardRow)[] } {
  type ReadRow = Reading & CardRow;
  const readings: ReadRow[] = (() => {
    let slot = C.readings.length;
    return withGhosts<Reading>(C.readings, GHOST_MIN.reading, () => {
      const s = slot++;
      const key = `reading:${y}`;
      return {
        id: ghostId(key, s),
        year: y,
        title: '',
        author: '',
        rate: 0,
        note: '',
        position: 0,
        ghost: true,
        gkey: key,
        gslot: s,
      };
    });
  })();

  type MovieRow = Movie & CardRow;
  const movies: MovieRow[] = (() => {
    let slot = C.movies.length;
    return withGhosts<Movie>(C.movies, GHOST_MIN.movie, () => {
      const s = slot++;
      const key = `movie:${y}`;
      return {
        id: ghostId(key, s),
        year: y,
        title: '',
        rate: 0,
        position: 0,
        ghost: true,
        gkey: key,
        gslot: s,
      };
    });
  })();
  return { readings, movies };
}

const ga = (r: CardRow, y: number, scope: string): string =>
  `${r.ghost ? ' data-ghost="1"' : ''}${r.ghost ? ` data-gkey="${r.gkey ?? ''}" data-gslot="${r.gslot ?? -1}"` : ''} data-tpl="reading" data-ctx="${y}" data-id="${r.id}" data-scope="${scope}"`;
const gm = (r: CardRow, y: number, scope: string): string =>
  `${r.ghost ? ' data-ghost="1"' : ''}${r.ghost ? ` data-gkey="${r.gkey ?? ''}" data-gslot="${r.gslot ?? -1}"` : ''} data-tpl="movie" data-ctx="${y}" data-id="${r.id}" data-scope="${scope}"`;

export async function render(route: Route): Promise<string> {
  const y = Number(route.date ?? store.me()?.today.slice(0, 4) ?? new Date().getFullYear());
  const C = await store.year(y);
  const scope = `year:${y}`;
  const { readings, movies } = buildCardRows(C, y);

  return `
  <div class="stack">
    <div class="sheet">
      <div class="sheet-title"><span class="muted">${y} · ${C.stats.books} 本</span><span>📎 阅读卡</span></div>
      ${readings
        .map(
          (r) => `
        <div class="read-card item-row" data-id="${r.id}">
          <div class="left">
            <input value="${esc(r.title)}" ${ga(r, y, scope)} data-bind="reading:${r.id}:title" placeholder="书名">
            <input class="sub" value="${esc(r.author)}" ${ga(r, y, scope)} data-bind="reading:${r.id}:author" placeholder="作者 / 备注">
            ${diamonds(`reading:${r.id}:rate`, r.rate, scope)}
          </div>
          <textarea class="free dotgrid" rows="4" ${ga(r, y, scope)} data-bind="reading:${r.id}:note" placeholder="摘录、想法…">${esc(r.note)}</textarea>
          ${r.ghost ? '' : delBtn('reading', String(y), r.id)}
        </div>`,
        )
        .join('')}
      <button class="add-row" data-act="add-item" data-tpl="reading" data-ctx="${y}">＋ 添加一本书</button>
    </div>
    <div class="sheet">
      <div class="sheet-title"><span class="muted">${y} · ${C.stats.movies} 部</span><span>🎬 电影卡</span></div>
      ${movies
        .map(
          (m) => `
        <div class="media-row item-row" data-id="${m.id}">
          <input value="${esc(m.title)}" ${gm(m, y, scope)} data-bind="movie:${m.id}:title" placeholder="电影名">
          ${diamonds(`movie:${m.id}:rate`, m.rate, scope)}
          ${m.ghost ? '' : delBtn('movie', String(y), m.id)}
        </div>`,
        )
        .join('')}
      <button class="add-row" data-act="add-item" data-tpl="movie" data-ctx="${y}">＋ 添加一部电影</button>
    </div>
  </div>`;
}

/** 手机版（Phone browsing views.cards）：双 tab（阅读卡/电影卡）切换 */
export async function renderMobile(route: Route): Promise<string> {
  const y = Number(route.date ?? store.me()?.today.slice(0, 4) ?? new Date().getFullYear());
  const C = await store.year(y);
  const scope = `year:${y}`;
  const { readings, movies } = buildCardRows(C, y);
  const tab = `<div class="seg full"><button data-act="cards-tab" data-v="0" class="${mobileUi.cardsTab ? '' : 'on'}">📎 阅读卡 · ${C.stats.books}</button><button data-act="cards-tab" data-v="1" class="${mobileUi.cardsTab ? 'on' : ''}">🎬 电影卡 · ${C.stats.movies}</button></div>`;
  if (!mobileUi.cardsTab)
    return `${tab}
  <div class="sheet">
    ${readings
      .map(
        (r) => `
      <div class="read-card" data-id="${r.id}">
        <div class="rc-top"><div>
          <input value="${esc(r.title)}" ${ga(r, y, scope)} data-bind="reading:${r.id}:title" placeholder="书名">
          <input class="sub" value="${esc(r.author)}" ${ga(r, y, scope)} data-bind="reading:${r.id}:author" placeholder="作者 / 备注">
        </div>${r.ghost ? '' : delBtn('reading', String(y), r.id)}</div>
        ${diamonds(`reading:${r.id}:rate`, r.rate, scope)}
        <textarea class="free dotgrid" ${ga(r, y, scope)} data-bind="reading:${r.id}:note" placeholder="摘录、想法…">${esc(r.note)}</textarea>
      </div>`,
      )
      .join('')}
    <button class="add-row" data-act="add-item" data-tpl="reading" data-ctx="${y}">＋ 添加一本书</button>
  </div>`;
  return `${tab}
  <div class="sheet">
    ${movies
      .map(
        (m) => `
      <div class="media-row" data-id="${m.id}">
        <input value="${esc(m.title)}" ${gm(m, y, scope)} data-bind="movie:${m.id}:title" placeholder="电影名">
        ${diamonds(`movie:${m.id}:rate`, m.rate, scope)}${m.ghost ? '' : delBtn('movie', String(y), m.id)}
      </div>`,
      )
      .join('')}
    <button class="add-row" data-act="add-item" data-tpl="movie" data-ctx="${y}">＋ 添加一部电影</button>
  </div>`;
}
