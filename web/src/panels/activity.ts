/**
 * 最近修改（docs/06 §7）：路由 #/activity。
 * GET /api/changes?limit=30，滚到底用 before 静默加载更多（IntersectionObserver 哨兵，
 * [UI-tweak] 不再显示「加载更多」指示文案）；
 * 每行：时间、来源徽章、summary，可撤销的带「撤销」按钮。
 */

import type { ChangeBrief, ChangeSource } from '@serai-agenda/shared/views';
import * as api from '../api.js';
import { errMsg, undoChange } from '../binding.js';
import { t } from '../i18n/index.js';
import { toast } from '../ui/toast.js';
import { esc } from '../ui/widgets.js';

const PAGE = 30;
let items: ChangeBrief[] = [];
let hasMore = true;
let loading = false;
let observer: IntersectionObserver | null = null;

const SRC_LABEL: Record<ChangeSource, string> = {
  web: 'activity.src.web',
  'web-agent': 'activity.src.web-agent',
  dsh: 'activity.src.dsh',
  api: 'activity.src.api',
  undo: 'activity.src.undo',
};

function srcLabel(s: ChangeSource): string {
  const k = SRC_LABEL[s];
  return k ? t(k) : s;
}

function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function rowHtml(c: ChangeBrief): string {
  return `<div class="activity-row">
    <time>${fmtTime(c.at)}</time>
    <span class="src-badge ${c.source}">${esc(srcLabel(c.source))}</span>
    <span class="sm">${esc(c.summary)}</span>
    ${c.undoneBy ? `<span class="muted">${t('activity.undone')}</span>` : c.undoable ? `<button class="ghost small" data-act="undo-change" data-id="${c.id}">${t('activity.undo')}</button>` : ''}
  </div>`;
}

function rowsHtml(): string {
  return items.map(rowHtml).join('');
}

/** 哨兵进入视口 → 静默加载下一页（无文案指示） */
function loadMore(): void {
  if (!hasMore || loading) return;
  const last = items[items.length - 1];
  if (!last) {
    return;
  }
  loading = true;
  void api
    .get<{ items: ChangeBrief[] }>(`api/changes?limit=${PAGE}&before=${last.id}`)
    .then((res) => {
      if (res.items.length < PAGE) hasMore = false;
      items = items.concat(res.items);
      const list = document.getElementById('activityList');
      if (list) list.innerHTML = rowsHtml();
      if (!hasMore) observer?.disconnect();
    })
    .catch((e: unknown) => {
      toast(errMsg(e));
    })
    .finally(() => {
      loading = false;
    });
}

export async function render(): Promise<string> {
  items = [];
  hasMore = true;
  const res = await api.get<{ items: ChangeBrief[] }>(`api/changes?limit=${PAGE}`);
  items = res.items;
  hasMore = items.length >= PAGE;
  if (!items.length)
    return `<div class="sheet muted">${t('activity.empty')}</div>`;
  return `<div class="sheet" id="activityList" style="padding:8px 20px">${rowsHtml()}</div><div id="activitySentinel" aria-hidden="true" style="height:1px"></div>`;
}

/** 渲染后挂滚动加载（main.ts 调用）：观察列表尾部哨兵，无可见文案 */
export function afterRender(root: HTMLElement): void {
  const scroller = root.closest('.view') ?? root;
  if (!observer) {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((en) => en.isIntersecting)) loadMore();
      },
      { root: scroller instanceof Element ? scroller : null, rootMargin: '80px' },
    );
  }
  observer.disconnect();
  const sentinel =
    root.querySelector<HTMLElement>('#activitySentinel') ??
    document.getElementById('activitySentinel');
  if (sentinel && hasMore) observer.observe(sentinel);
}

/** 撤销按钮入口（binding 的 data-act="undo-change" 已接） */
export { undoChange };
