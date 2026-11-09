/**
 * 项目视图（[Project-redesign p1] 改版）：
 * 列表 = 粘性分段（全部/A/B/C）＋「＋ 新建」（2 步：抽屉填标题 → 保存即
 * project.create(带 title) + 进详情）＋ 分组（逾期 / 本周到期 / 以后 / 无期限，
 * 折叠态记 localStorage 'sa.projGroups'）＋ 索引卡行（标题 + 小字 + 进度环）。
 * 详情 = 单页纸五段（页眉 / 进度带 / 事项目标 / 三组清单 / 事项小结）+ 星期条。
 * 写入全部走既有 data-bind / data-act 协议（binding.ts），本模块只产 HTML 与
 * 视图本地状态（ui/projstate.ts）。
 */

import type { Project, ProjectBrief, ProjectItem as ProjectGroupItem } from '@serai-agenda/shared/views';
import { addDays, parseYmd, weekdaySundayFirst } from '@serai-agenda/shared/dates';
import type { Route } from '../router.js';
import * as store from '../store.js';
import { t, type TKey } from '../i18n/index.js';
import { MOODS, moodNames } from '../ui/icons.js';
import {
  isDetailGroupOpen,
  isGroupCollapsed,
  projUi,
  summaryToastOnce,
} from '../ui/projstate.js';
import { toast } from '../ui/toast.js';
import { WD, esc, iconRow, weekdays } from '../ui/widgets.js';

/** 列表行 = ProjectBrief + 从详情缓存派生的 mood / weekMask（ProjectBrief 协议不变） */
export type ProjRow = ProjectBrief & {
  mood: number | null;
  weekMask: number;
  archived?: boolean;
};

async function decorate(list: ProjectBrief[], archived: boolean): Promise<ProjRow[]> {
  const fulls = await Promise.all(
    list.map((x) => store.project(x.id).catch(() => null)),
  );
  return list.map((x, i) => ({
    ...x,
    mood: fulls[i]?.mood ?? null,
    weekMask: fulls[i]?.weekMask ?? 0,
    ...(archived ? { archived: true } : {}),
  }));
}

async function loadRows(): Promise<ProjRow[]> {
  return decorate(await store.projects(), false);
}

/** 已归档行（[Project-redesign p2]）：归档 = 软删复用，接口带 archived=1 */
async function loadArchived(): Promise<ProjRow[]> {
  return decorate(await store.projectsArchived(), true);
}

export type GroupKey = 'overdue' | 'week' | 'later' | 'nodate' | 'archived';

const GROUP_META: { key: GroupKey; labelKey: TKey; defaultOpen: boolean }[] = [
  { key: 'overdue', labelKey: 'project.groupOverdue', defaultOpen: true },
  { key: 'week', labelKey: 'project.groupThisWeek', defaultOpen: true },
  { key: 'later', labelKey: 'project.groupLater', defaultOpen: false },
  { key: 'nodate', labelKey: 'project.groupNoDate', defaultOpen: false },
  { key: 'archived', labelKey: 'project.groupArchived', defaultOpen: false },
];

/** 今天所在周的周日（周日为一周结束） */
export function weekSundayOf(today: string): string {
  const p = parseYmd(today);
  if (!p) return today;
  const dow = weekdaySundayFirst(p.year, p.month, p.day);
  return addDays(today, (7 - dow) % 7) ?? today;
}

/** 分组：逾期（date<today）/ 本周到期（today≤date≤本周日）/ 以后（更晚）/ 无期限 */
export function groupProjects(
  rows: ProjRow[],
  today: string,
): Record<Exclude<GroupKey, 'archived'>, ProjRow[]> {
  const sun = weekSundayOf(today);
  const out: Record<Exclude<GroupKey, 'archived'>, ProjRow[]> = {
    overdue: [],
    week: [],
    later: [],
    nodate: [],
  };
  for (const r of rows) {
    if (!r.date) out.nodate.push(r);
    else if (r.date < today) out.overdue.push(r);
    else if (r.date <= sun) out.week.push(r);
    else out.later.push(r);
  }
  return out;
}

const mmdd = (d: string): string => d.slice(5).replace('-', '/');

/** 24px 迷你进度环；filled=0 显示空环 */
export function ringSvg(done: number, filled: number): string {
  const r = 10;
  const c = 2 * Math.PI * r;
  const pct = filled > 0 ? Math.min(1, done / filled) : 0;
  const arc =
    filled > 0 && pct > 0
      ? `<circle cx="12" cy="12" r="${r}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${(c * pct).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 12 12)"/>`
      : '';
  return `<svg class="prow-ring" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="12" cy="12" r="${r}" fill="none" stroke="var(--line)" stroke-width="2.5"/>${arc}</svg>`;
}

const moodMini = (mood: number | null): string =>
  mood !== null && MOODS[mood]
    ? `<span class="prow-mood">${MOODS[mood]}</span>`
    : '';

function rowHtml(r: ProjRow, activeId: string | null, mobile: boolean): string {
  const recur =
    r.weekMask !== 0
      ? `<span class="prow-recur" title="${t('project.week')}">↻</span>`
      : '';
  const parts: string[] = [];
  if (r.date) parts.push(t('project.dueShort', { d: mmdd(r.date) }));
  const mood = moodMini(r.mood);
  if (mood) parts.push(mood);
  // [Project-v2 p2] 进度规则：filledCount==0 不显示进度（只剩日期·心情）
  if (r.filledCount > 0) parts.push(`<span>${r.doneCount}/${r.filledCount}</span>`);
  const subHtml = parts.join('<span class="prow-sep">·</span>');
  // [Project-redesign p2] 移动列表行左滑露出「归档」；
  // [Project-v3] 归档行右滑露出红色「删除」（hardDelete 确认 sheet，与 ⋯ 菜单同一条链路）
  const act = mobile
    ? r.archived
      ? `<button class="prow-act prow-del" data-act="del-project" data-id="${r.id}">${t('project.del')}</button>`
      : `<button class="prow-act" data-act="archive-project" data-id="${r.id}">${t('project.archive')}</button>`
    : '';
  return `<div class="prow-wrap" data-id="${r.id}">${act}<button class="prow ${activeId === r.id ? 'active' : ''}" data-act="pick-project" data-id="${r.id}">
    <span class="prow-main">
      <span class="prow-title">${recur}${esc(r.title || t('project.untitled'))}</span>
      <span class="prow-sub">${subHtml}</span>
    </span>
    ${r.filledCount > 0 ? ringSvg(r.doneCount, r.filledCount) : ''}
  </button></div>`;
}

function listPanel(
  rows: ProjRow[],
  activeId: string | null,
  opts: { mobile: boolean; archived?: ProjRow[] } = { mobile: false },
): string {
  const archived = opts.archived ?? [];
  const today = store.me()?.today ?? '';
  const filtered =
    projUi.filter === 'all'
      ? rows
      : rows.filter((r) => r.priority === projUi.filter);
  const groups = groupProjects(filtered, today);
  const archFiltered =
    projUi.filter === 'all'
      ? archived
      : archived.filter((r) => r.priority === projUi.filter);
  const seg = (v: 'all' | 'A' | 'B' | 'C', label: string): string =>
    `<button class="${projUi.filter === v ? 'on' : ''}" data-act="proj-filter" data-v="${v}">${label}</button>`;
  const bar = `<div class="plist-bar">
    <div class="plist-seg">${seg('all', t('project.filterAll'))}${seg('A', 'A')}${seg('B', 'B')}${seg('C', 'C')}</div>
    <button class="plist-new" data-act="new-project">${t('project.newShort')}</button>
  </div>`;
  // [Project-v2 p3] 新建项目输入：内联抽屉 → 统一 pop-card sheet（标题 + 保存/取消）
  const newBox = projUi.newOpen
    ? `<div class="pop-scrim" data-act="cancel-new-project"></div>
      <div class="pop-card show">
        <div class="grabber"></div>
        <div class="pop-head">${t('project.newBtn')}</div>
        <input id="newTitle" class="new-title-input" placeholder="${t('project.namePh')}" autocomplete="off" maxlength="200">
        <div class="pop-btns">
          <button class="ghost" data-act="cancel-new-project">${t('project.cancel')}</button>
          <button class="primary" data-act="save-new-project">${t('project.save')}</button>
        </div>
      </div>`
    : '';
  const body = GROUP_META.map((meta) => {
    const list = meta.key === 'archived' ? archFiltered : groups[meta.key];
    if (list.length === 0) return '';
    const collapsed = isGroupCollapsed(meta.key, meta.defaultOpen);
    return `<section class="plist-group">
      <button class="plist-ghead" data-act="proj-group" data-g="${meta.key}" data-def="${meta.defaultOpen ? 1 : 0}">
        <span>${t(meta.labelKey)}</span><span class="plist-cnt">${list.length}</span><span class="pd-chev ${collapsed ? '' : 'up'}">⌄</span>
      </button>
      ${collapsed ? '' : `<div class="plist-gbody">${list.map((r) => rowHtml(r, activeId, opts.mobile)).join('')}</div>`}
    </section>`;
  }).join('');
  const empty =
    filtered.length === 0 && archFiltered.length === 0
      ? `<div class="plist-empty muted">${t('project.empty')}</div>`
      : '';
  return `${bar}${newBox}${body}${empty}`;
}

function itemRow(
  it: ProjectGroupItem,
  gi: number,
  i: number,
  id: string,
  scope: string,
  readonly: boolean,
): string {
  const filled = it.text.trim() !== '';
  const acts = readonly
    ? ''
    : filled
        ? `<span class="pd-acts">
            <button class="pd-act-btn" data-act="move-item" data-g="${gi}" data-i="${i}">${t('project.move')}</button>
            <button class="pd-act-btn" data-act="del-pitem" data-id="${id}" data-g="${gi}" data-i="${i}" aria-label="${t('common.delete')}">✕</button>
          </span>`
        : '';
  // [Project-redesign p3] 长按行进入多选：复选框态，点行切换选中
  const check =
    projUi.multi.on && !readonly
      ? `<input type="checkbox" class="pd-check" data-act="multi-tick" data-g="${gi}" data-i="${i}" ${projUi.multi.sel.has(`${gi}:${i}`) ? 'checked' : ''} aria-label="${t('project.multiPick')}">`
      : '';
  return `<div class="pd-rowwrap" data-row="${gi}-${i}">
    <div class="bullet ${it.done ? 'done' : ''}" data-g="${gi}" data-i="${i}">
      <button class="pt-dot ${it.done ? 'on' : ''}" data-act="toggle" data-bind="pitem:${id}:${gi}:${i}:done" data-scope="${scope}" aria-label="${t('common.done')}"></button>
      ${check}
      <input value="${esc(it.text)}" data-bind="pitem:${id}:${gi}:${i}:text" data-scope="${scope}" placeholder="${t('project.itemPh')}">
      ${acts}
    </div>
  </div>`;
}

/** [Project-v2 p2] 组末尾占位行：首次输入 → project.item.add 带该值 */
function ghostRow(grp: number, slot: number, id: string, scope: string): string {
  return `<div class="pd-rowwrap pd-ghostrow">
    <div class="bullet">
      <span class="pt-dot ghost" aria-hidden="true"></span>
      <input value="" data-ghost="1" data-tpl="pitem" data-ctx="${id}" data-g="${grp}"
        data-gkey="pitem:${id}:${grp}" data-gslot="${slot}" data-scope="${scope}"
        data-bind="pitem:${id}:${grp}:g${slot}:text" placeholder="${t('project.itemPh')}">
    </div>
  </div>`;
}

function detailPanel(p: Project, opts: { mobile: boolean }): string {
  const id = p.id;
  const archived = p.archived === true; // [Project-redesign p2] 只读 + 恢复
  const scope = `project:${id}`;
  const b = (path: string): string => `project:${id}:${path}`;
  const week = WD.map((_, i) => ((p.weekMask >> i) & 1) === 1);
  const flat = p.groups.flatMap((g) => g.items);
  const done = flat.filter((x) => x.done).length;
  const today = store.me()?.today ?? '';
  const tp = parseYmd(today);
  const todayIdx = tp ? weekdaySundayFirst(tp.year, tp.month, tp.day) : -1;
  // [Project-v2 p2/p3] ⋯ 菜单：归档（软删）+ 删除（真删 hardDelete）；归档组内只留「删除」。
  // 弹层统一 agenda 风格 pop-card（桌面居中 / 移动底部）
  const menu = projUi.menuOpen
    ? `<div class="pop-scrim" data-act="pd-menu"></div>
      <div class="pop-card show">
        <div class="grabber"></div>
        <div class="pop-head">${t('project.menu')}</div>
        ${archived ? '' : `<button class="pop-opt" data-act="archive-project" data-id="${id}">${t('project.archiveDone')}</button>`}
        <button class="pop-opt danger" data-act="del-project" data-id="${id}">${t('project.hardDel')}</button>
        <button class="pop-cancel" data-act="pd-menu">${t('project.cancel')}</button>
      </div>`
    : '';
  const banner = archived
    ? `<div class="pd-banner"><span>${t('project.archivedBanner')}</span><button class="pd-restore" data-act="restore-project" data-id="${id}">${t('project.restore')}</button></div>`
    : '';
  // [Project-v2 p3] 长按三选弹层改 pop-card sheet（桌面 hover 内联小卡保留原交互）
  const prioHover = `<span class="pd-priopop">${['A', 'B', 'C']
    .map(
      (x) =>
        `<button class="${x === p.priority ? 'on' : ''}" data-act="prio-pick" data-v="${x}" data-bind="${b('priority')}" data-scope="${scope}">${x}</button>`,
    )
    .join('')}</span>`;
  const prioPop = projUi.prioPick
    ? `<div class="pop-scrim" data-act="prio-close"></div>
      <div class="pop-card show">
        <div class="grabber"></div>
        <div class="pop-head">${t('project.priorityLabel')}</div>
        ${['A', 'B', 'C']
          .map(
            (x) =>
              `<button class="pop-opt ${x === p.priority ? 'on' : ''}" data-act="prio-pick" data-v="${x}" data-bind="${b('priority')}" data-scope="${scope}">${x}</button>`,
          )
          .join('')}
        <button class="pop-cancel" data-act="prio-close">${t('project.cancel')}</button>
      </div>`
    : '';
  // [Project-v2 p2] 进度规则：只有已写入的条目参与进度（未写入不显示方格）；全空整段隐藏
  const written = p.groups.map((g) => ({ grp: g.grp, items: g.items.filter((it) => it.text.trim() !== '') })).filter((g) => g.items.length > 0);
  const bandTotal = written.reduce((n, g) => n + g.items.length, 0);
  const band =
    bandTotal === 0
      ? ''
      : `<div class="pd-band">
    ${written
      .map(
        (g) =>
          `<span class="pd-band-g">${g.items
            .map((it) => {
              return `<button class="pd-cell ${it.done ? 'on' : 'lit'}" data-act="pd-jump" data-g="${g.grp}" data-i="${it.idx}" aria-label="${t('project.groupN', { n: g.grp + 1 })} ${it.idx + 1}"></button>`;
            })
            .join('')}</span>`,
      )
      .join('')}
    <span class="pd-band-count">${done}/${bandTotal}</span>
  </div>`;
  const groups = p.groups
    .map((g) => {
      const gf = g.items.filter((x) => x.text.trim() !== '').length;
      const open = isDetailGroupOpen(id, g.grp, gf);
      // [Project-v2 p2] 组头部 = 衬线纯数字 + 组小标题 input + 折叠计数
      const head = `<div class="pgrp-head">
        <button class="pgrp-fold" data-act="pd-group" data-id="${id}" data-g="${g.grp}" data-filled="${gf}" aria-label="${t('project.groupN', { n: g.grp + 1 })}">
          <span class="pgrp-num">${g.grp + 1}</span><span class="pd-chev ${open ? 'up' : ''}">⌄</span>
        </button>
        <input class="pgrp-title" value="${esc(g.title)}" data-bind="project:${id}:group:${g.grp}:title" data-scope="${scope}" placeholder="${t('project.groupTitlePh')}" maxlength="200">
        <span class="pgrp-cnt">${gf}/${g.items.length}</span>
      </div>`;
      const rows = open
        ? g.items
            .map((it) => itemRow(it, g.grp, it.idx, id, scope, archived))
            .join('') +
          (archived ? '' : [0, 1, 2].map((k) => ghostRow(g.grp, k, id, scope)).join(''))
        : '';
      const add = archived
        ? ''
        : `<button class="pgrp-add" data-act="add-pitem" data-id="${id}" data-g="${g.grp}">${t('project.addItem')}</button>`;
      return `<div class="pd-group" data-g="${g.grp}">${head}${rows}${add}</div>`;
    })
    .join('');
  const addGroup = archived
    ? ''
    : `<button class="pgrp-addgroup" data-act="add-pgroup" data-id="${id}">${t('project.addGroup')}</button>`;
  // [Project-v2 p3] 移组弹层：目标 = 全部现存组（显示组小标题，空标题回退「第N组」）
  const movePop =
    projUi.movePick && !archived
      ? (() => {
          const [mg, mi] = projUi.movePick.split('-').map(Number);
          const targets = p.groups.filter((g) => g.grp !== mg);
          if (targets.length === 0) return '';
          return `<div class="pop-scrim" data-act="move-cancel"></div>
            <div class="pop-card show">
              <div class="grabber"></div>
              <div class="pop-head">${t('project.move')}</div>
              ${targets
                .map(
                  (g) =>
                    `<button class="pop-opt" data-act="move-to" data-id="${id}" data-g="${mg}" data-i="${mi}" data-to="${g.grp}">${esc(g.title.trim()) || t('project.groupN', { n: g.grp + 1 })}</button>`,
                )
                .join('')}
              <button class="pop-cancel" data-act="move-cancel">${t('project.cancel')}</button>
            </div>`;
        })()
      : '';
  const firstLine = p.summary.split('\n')[0] ?? '';
  const summary = projUi.summaryOpen
    ? `<textarea class="free lined" rows="6" data-bind="${b('summary')}" data-scope="${scope}" placeholder="${t('project.summaryPh')}">${esc(p.summary)}</textarea>`
    : `<button class="pd-sum-prev ${firstLine ? '' : 'empty'}" data-act="pd-summary">${esc(firstLine) || t('project.summaryPh')}</button>`;
  const multiBar =
    projUi.multi.on && !archived
      ? `<div class="pd-scrim" data-act="multi-cancel"></div>
        <div class="pd-multibar pop-card-float">
          <button class="ghost" data-act="multi-cancel">${t('common.cancel')}</button>
          <button class="primary" data-act="multi-done" data-id="${id}" ${projUi.multi.sel.size === 0 ? 'disabled' : ''}>${t('project.checkN', { n: projUi.multi.sel.size })}</button>
        </div>`
      : '';
  return `<div class="pd ${archived ? 'pd-readonly' : ''} ${projUi.multi.on && !archived ? 'multi-mode' : ''}">
    ${banner}
    <div class="pd-head">
      <div class="pd-row1">
        ${opts.mobile ? `<button class="pd-back" data-act="proj-back" aria-label="${t('project.back')}">‹</button>` : ''}
        <input class="title-input pd-title" value="${esc(p.title)}" data-bind="${b('title')}" data-scope="${scope}" placeholder="${t('project.namePh')}">
        <button class="pd-menu-btn" data-act="pd-menu" aria-label="${t('project.menu')}">⋯</button>
      </div>
      ${menu}
      <div class="pd-row2">
        <span class="pd-priowrap"><button class="prio" data-act="cycle-prio" data-bind="${b('priority')}" data-prio="${p.priority}" data-scope="${scope}" title="${t('project.prioHint')}">${t('project.priorityLabel')} ${p.priority}</button>${prioHover}</span>
        <span class="pd-mood">${iconRow(b('mood'), p.mood ?? -1, MOODS, moodNames(), scope)}</span>
        <span class="pd-date"><span class="muted">${t('project.dateLabel')}</span> <button class="pd-datebtn ${p.date ? '' : 'empty'}" data-act="pick-date" data-id="${id}" data-d="${p.date ?? ''}">${p.date ? esc(p.date) : t('project.datePick')}</button>${p.date ? `<button class="pd-dateclear" data-act="clear-date" data-id="${id}">${t('project.clearDate')}</button>` : ''}</span>
      </div>
    </div>
    ${band}
    <div class="pd-sec pd-goal">
      <div class="pd-sec-head"><span class="pd-sec-t">${t('project.goals')}</span>
        <button class="pd-toggle" data-act="pd-goals">${projUi.goalsOpen ? t('project.collapse') : t('project.expand')}</button></div>
      <textarea class="free lined" rows="${projUi.goalsOpen ? 10 : 3}" data-bind="${b('goals')}" data-scope="${scope}" placeholder="${t('project.goalsPh')}">${esc(p.goals)}</textarea>
    </div>
    <div class="pd-sec pd-groups">${groups}${addGroup}</div>
    <div class="pd-sec pd-sum">
      <div class="pd-sec-head"><span class="pd-sec-t">${t('project.summary')}</span>
        <button class="pd-toggle" data-act="pd-summary">${projUi.summaryOpen ? t('project.collapse') : t('project.expand')}</button></div>
      ${summary}
    </div>
    <div class="pd-week">
      <span class="pd-week-lbl">${t('project.week')} <span class="muted">${t('project.weekHint')}</span></span>
      ${weekdays(week, b('week'), scope, p.weekMask, todayIdx)}
    </div>
    ${opts.mobile && !archived ? `<button class="danger" data-act="del-project" data-id="${id}">${t('project.delFull')}</button>` : ''}
    ${multiBar}${movePop}${prioPop}
  </div>`;
}

/** 15/15 全部完成 → toast 引导写小结（每项目最多提示一次，localStorage 记） */
function checkAllDone(p: Project): void {
  if (p.archived) return;
  const flat = p.groups.flatMap((g) => g.items).filter((x) => x.text.trim() !== '');
  const done = flat.filter((x) => x.done).length;
  // [Project-v2] 引导判定：已写入条目全部勾选（未写入条目不计入进度）
  if (done === 0 || done !== flat.length) return;
  if (!summaryToastOnce(p.id)) return;
  toast(t('project.allDoneToast'), {
    label: t('project.writeSummary'),
    onClick: () =>
      document
        .querySelector('.pd-sum')
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
  });
}

async function detailHtml(id: string, mobile: boolean): Promise<string> {
  let p: Project;
  try {
    p = await store.project(id);
  } catch {
    return `<div class="sheet muted">${t('project.missing')}</div>`;
  }
  const html = detailPanel(p, { mobile });
  checkAllDone(p);
  return html;
}

export async function render(route: Route): Promise<string> {
  const rows = await loadRows();
  const id = route.id ?? rows[0]?.id ?? null;
  const list = `<aside class="plist">${listPanel(rows, id, {
    mobile: false,
    archived: await loadArchived(),
  })}</aside>`;
  const main = id
    ? await detailHtml(id, false)
    : `<div class="sheet muted">${t('project.empty')}</div>`;
  return `<div class="proj-wrap">${list}<div class="pd-main">${main}</div></div>`;
}

/** 手机版：#/project = 列表页；#/project/<id> = 详情页（全宽单页纸） */
export async function renderMobile(route: Route): Promise<string> {
  const rows = await loadRows();
  if (!route.id)
    return `<div class="plist">${listPanel(rows, null, {
      mobile: true,
      archived: await loadArchived(),
    })}</div>`;
  return detailHtml(route.id, true);
}
