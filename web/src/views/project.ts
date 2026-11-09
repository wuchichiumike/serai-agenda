/**
 * 项目视图（prototype views.project 原样迁移；列表来自 store.projects()，
 * 「＋ 新建项目」生成 project.create（id 客户端生成）后跳转，删除走 confirm +
 * toast 撤销（docs/06 §6））。
 */

import type { Project } from '@serai-agenda/shared/views';
import type { Route } from '../router.js';
import * as store from '../store.js';
import { t } from '../i18n/index.js';
import { MOODS, moodNames } from '../ui/icons.js';
import { WD, esc, iconRow, weekdays } from '../ui/widgets.js';

export async function render(route: Route): Promise<string> {
  const list = await store.projects();
  const id = route.id ?? list[0]?.id ?? null;

  const listHtml = `<div class="proj-list">${list
    .map(
      (x) => `<button class="proj-item ${id === x.id ? 'active' : ''}" data-act="pick-project" data-id="${x.id}">
      <div class="pt">${esc(x.title || t('project.untitled'))}</div>
      <div class="pm">${t('project.priorityLabel')} ${x.priority} · ${x.date || t('project.noDate')} · ${x.doneCount}/${x.filledCount}</div></button>`,
    )
    .join('')}<button class="add-row" data-act="new-project">${t('project.newBtn')}</button></div>`;

  if (!id) return `<div class="proj-wrap">${listHtml}<div class="sheet muted">${t('project.empty')}</div></div>`;

  let p: Project;
  try {
    p = await store.project(id);
  } catch {
    return `<div class="proj-wrap">${listHtml}<div class="sheet muted">${t('project.missing')}</div></div>`;
  }
  const scope = `project:${id}`;
  const b = (path: string): string => `project:${id}:${path}`;
  const week = WD.map((_, i) => ((p.weekMask >> i) & 1) === 1);
  const group = (g: Project['items'][number], gi: number): string =>
    `<div style="margin-bottom:14px"><div class="group-num">${gi + 1}</div>${g
      .map(
        (it, i) => `
    <div class="bullet ${it.done ? 'done' : ''}">
      <button class="pt-dot ${it.done ? 'on' : ''}" data-act="toggle" data-bind="pitem:${id}:${gi}:${i}:done" data-scope="${scope}"></button>
      <input value="${esc(it.text)}" data-bind="pitem:${id}:${gi}:${i}:text" data-scope="${scope}">
    </div>`,
      )
      .join('')}</div>`;

  return `
  <div class="proj-wrap">
    ${listHtml}
    <div class="sheet">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        ${iconRow(b('mood'), p.mood ?? -1, MOODS, moodNames(), scope)}
        <span style="font-family:var(--serif);font-size:20px;font-weight:600">${t('project.sectionLabel')}</span>
      </div>
      <input class="title-input" value="${esc(p.title)}" data-bind="${b('title')}" data-scope="${scope}" placeholder="${t('project.namePh')}">
      <div class="proj-meta">
        <span class="prio" data-act="cycle-prio" data-prio="${p.priority}" style="cursor:pointer" title="${t('project.prioHint')}">${t('project.priorityLabel')} ${p.priority}</span>
        <label class="muted">${t('project.dateLabel')} <input type="date" class="meta-input" value="${p.date ?? ''}" data-bind="${b('date')}" data-scope="${scope}"></label>
        <button class="ghost small" data-act="del-project" data-id="${id}" style="margin-left:auto">${t('project.del')}</button>
      </div>
      <div class="proj-body">
        <div class="stack">
          <div class="sheet" style="box-shadow:none"><div class="sheet-title">${t('project.goals')}</div>
            <textarea class="free lined" rows="7" data-bind="${b('goals')}" data-scope="${scope}">${esc(p.goals)}</textarea></div>
          <div class="sheet" style="box-shadow:none"><div class="sheet-title">${t('project.summary')}</div>
            <textarea class="free lined" rows="6" data-bind="${b('summary')}" data-scope="${scope}">${esc(p.summary)}</textarea></div>
        </div>
        <div>${p.items.map((g, gi) => group(g, gi)).join('')}</div>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:6px">${weekdays(week, b('week'), scope, p.weekMask)}</div>
    </div>
  </div>`;
}

/** 手机版（Phone browsing views.project）：横向项目 chips + 单列 sheet 堆叠 */
export async function renderMobile(route: Route): Promise<string> {
  const list = await store.projects();
  const id = route.id ?? list[0]?.id ?? null;

  const chips = `<div class="chips-scroll">${list
    .map(
      (x) => `<button class="pchip ${id === x.id ? 'active' : ''}" data-act="pick-project" data-id="${x.id}">
      <div class="pt">${esc(x.title || t('project.untitled'))}</div>
      <div class="pm">${x.priority} · ${x.doneCount}/${x.filledCount}${x.date ? ` · ${x.date.slice(5).replace('-', '/')}` : ''}</div></button>`,
    )
    .join('')}<button class="pchip add" data-act="new-project">${t('project.newShort')}</button></div>`;

  if (!id) return `${chips}<div class="sheet empty">${t('project.empty')}</div>`;

  let p: Project;
  try {
    p = await store.project(id);
  } catch {
    return `${chips}<div class="sheet muted">${t('project.missing')}</div>`;
  }
  const scope = `project:${id}`;
  const b = (path: string): string => `project:${id}:${path}`;
  const week = WD.map((_, i) => ((p.weekMask >> i) & 1) === 1);
  const all = p.items.flat().filter((i) => i.text);
  const done = all.filter((i) => i.done).length;
  const group = (g: Project['items'][number], gi: number): string =>
    `<div class="group"><div class="group-num">${gi + 1}</div>${g
      .map(
        (it, i) => `
    <div class="bullet ${it.done ? 'done' : ''}">
      <button class="pt-dot ${it.done ? 'on' : ''}" data-act="toggle" data-bind="pitem:${id}:${gi}:${i}:done" data-scope="${scope}" aria-label="${t('common.done')}"></button>
      <input value="${esc(it.text)}" data-bind="pitem:${id}:${gi}:${i}:text" data-scope="${scope}">
    </div>`,
      )
      .join('')}</div>`;

  return `
  ${chips}
  <div class="sheet">
    <div class="proj-top">${iconRow(b('mood'), p.mood ?? -1, MOODS, moodNames(), scope)}<span class="lbl">${t('project.sectionLabel')}</span></div>
    <input class="title-input" value="${esc(p.title)}" data-bind="${b('title')}" data-scope="${scope}" placeholder="${t('project.namePh')}">
    <div class="proj-meta">
      <button class="prio" data-act="cycle-prio" data-bind="${b('priority')}" data-prio="${p.priority}" data-scope="${scope}">${t('project.priorityLabel')} ${p.priority}</button>
      <label class="muted">${t('project.dateLabel')} <input type="date" class="meta-input" value="${p.date ?? ''}" data-bind="${b('date')}" data-scope="${scope}"></label>
    </div>
    <div class="progress"><i style="width:${all.length ? Math.round((done / all.length) * 100) : 0}%"></i></div>
    <div class="muted" style="margin-top:4px">${t('project.done', { done, all: all.length })}</div>
  </div>
  <div class="sheet">${p.items.map((g, gi) => group(g, gi)).join('')}</div>
  <div class="sheet"><div class="sheet-title">${t('project.goals')}</div>
    <textarea class="free lined" rows="4" data-bind="${b('goals')}" data-scope="${scope}">${esc(p.goals)}</textarea></div>
  <div class="sheet"><div class="sheet-title">${t('project.summary')}</div>
    <textarea class="free lined" rows="3" data-bind="${b('summary')}" data-scope="${scope}">${esc(p.summary)}</textarea></div>
  <div class="sheet"><div class="sheet-title">${t('project.week')} <span class="muted">${t('project.weekHint')}</span></div>
    <div style="display:flex;justify-content:space-between">${weekdays(week, b('week'), scope, p.weekMask)}</div></div>
  <button class="danger" data-act="del-project" data-id="${id}">${t('project.delFull')}</button>`;
}
