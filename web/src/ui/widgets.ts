/**
 * 渲染小组件（prototype app.js 的 diamonds / iconRow / weekdays / listRows /
 * travelRows 原样迁移；data-bind 换成 docs/06 §4 的 `<kind>:<args>` 格式）。
 * WD_CN / MONTH_EN 保留导出（兼容），数据源已转调 i18n 数组。
 */

import { MONTHS, WEEKDAYS, t } from '../i18n/index.js';

export const pad = (n: number): string => String(n).padStart(2, '0');

export const WD = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
export const WD_CN: readonly string[] = WEEKDAYS.zh;
export const MONTH_EN: readonly string[] = MONTHS.en;
/** 5..24 共 20 格（D13） */
export const HOURS = Array.from({ length: 20 }, (_, i) => i + 5);
export const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

export const esc = (s: unknown): string =>
  String(s ?? '').replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
  );

export const diamonds = (bind: string, val: number, scope: string): string =>
  `<span class="diamonds" data-val="${val}">${range(5)
    .map(
      (i) =>
        `<button data-act="rate" data-bind="${bind}" data-scope="${scope}" data-v="${i + 1}" class="${i < val ? 'on' : ''}" title="${i + 1}">${i < val ? '◆' : '◇'}</button>`,
    )
    .join('')}</span>`;

export const iconRow = (
  bind: string,
  val: number,
  icons: readonly string[],
  names: readonly string[],
  scope: string,
): string =>
  `<div class="icon-row" data-val="${val}">${icons
    .map(
      (ic, i) =>
        `<button class="icon-btn ${val === i ? 'on' : ''}" data-act="pick" data-bind="${bind}" data-scope="${scope}" data-v="${i}" title="${names[i]}">${ic}</button>`,
    )
    .join('')}</div>`;

export const weekdays = (
  activeIdx: number | boolean[],
  bindPrefix?: string,
  scope?: string,
  mask?: number,
  todayIdx?: number,
): string =>
  `<div class="weekdays"${mask !== undefined ? ` data-mask="${mask}"` : ''}>${WD.map((w, i) => {
    const on = Array.isArray(activeIdx) ? activeIdx[i] : activeIdx === i;
    const today = todayIdx !== undefined && todayIdx === i ? ' today' : '';
    return bindPrefix
      ? `<span class="${on ? 'on' : ''}${today}" data-act="toggle" data-bind="${bindPrefix}:${i}" data-scope="${scope ?? ''}" style="cursor:pointer">${w}</span>`
      : `<span class="${on ? 'on' : ''}${today}">${w}</span>`;
  }).join('')}</div>`;

/** 列表行（todo / wish / shopping 通用；ghost = 占位行） */
export type ListRow = {
  id: string;
  text: string;
  done: boolean;
  city?: string;
  ghost?: boolean;
  gkey?: string;
  gslot?: number;
};

export type ListOpts = {
  /** add/del Op 模板：todo|wish|shopping|travel|reading|movie */
  tpl: string;
  /** todo=月份，其它=年份 */
  ctx: string;
  /** 缓存 scope：month:… / year:… */
  scope: string;
  ph?: string;
  addLabel?: string;
};

/** 占位行输入框携带注册表坐标，首次输入时 binding 用它发 *.add */
function rowAttrs(r: ListRow, opts: ListOpts): string {
  const ghost = r.ghost ? ' data-ghost="1"' : '';
  const g = r.ghost ? ` data-gkey="${r.gkey ?? ''}" data-gslot="${r.gslot ?? -1}"` : '';
  return `${ghost}${g} data-tpl="${opts.tpl}" data-ctx="${opts.ctx}" data-id="${r.id}" data-scope="${opts.scope}"`;
}

export function listRows(kind: string, rows: ListRow[], opts: ListOpts): string {
  const a = (r: ListRow, field: string): string =>
    `${rowAttrs(r, opts)} data-bind="${kind}:${r.id}:${field}"`;
  return `<div class="todo-list">${rows
    .map(
      (r) => `
  <div class="todo ${r.done ? 'done' : ''}" data-id="${r.id}">
    <input type="checkbox" ${r.done ? 'checked' : ''} ${a(r, 'done')}>
    <input type="text" value="${esc(r.text)}" placeholder="${opts.ph ?? ''}" ${a(r, 'text')}>
    ${r.ghost ? '' : `<button class="x" data-act="del-item" data-tpl="${opts.tpl}" data-ctx="${opts.ctx}" data-id="${r.id}">✕</button>`}
  </div>`,
    )
    .join('')}
  <button class="add-row" data-act="add-item" data-tpl="${opts.tpl}" data-ctx="${opts.ctx}">${opts.addLabel ?? t('common.add')}</button></div>`;
}

/** 旅行清单行（城市 · 做的事） */
export function travelRows(rows: ListRow[], opts: ListOpts): string {
  const a = (r: ListRow, field: string): string =>
    `${rowAttrs(r, opts)} data-bind="list:${r.id}:${field}"`;
  return `<div class="todo-list">${rows
    .map(
      (r) => `
  <div class="todo travel ${r.done ? 'done' : ''}" data-id="${r.id}">
    <input type="checkbox" ${r.done ? 'checked' : ''} ${a(r, 'done')} title="${t('yearly.travelHint')}">
    <input type="text" class="city" value="${esc(r.city ?? '')}" placeholder="${t('common.city')}" ${a(r, 'city')}>
    <span class="sep">·</span>
    <input type="text" value="${esc(r.text)}" placeholder="${t('common.todoDo')}" ${a(r, 'text')}>
    ${r.ghost ? '' : `<button class="x" data-act="del-item" data-tpl="travel" data-ctx="${opts.ctx}" data-id="${r.id}">✕</button>`}
  </div>`,
    )
    .join('')}
  <button class="add-row" data-act="add-item" data-tpl="travel" data-ctx="${opts.ctx}">${opts.addLabel ?? t('common.add')}</button></div>`;
}

export const delBtn = (tpl: string, ctx: string, id: string): string =>
  `<button class="x" data-act="del-item" data-tpl="${tpl}" data-ctx="${ctx}" data-id="${id}" title="${t('common.delete')}">✕</button>`;
