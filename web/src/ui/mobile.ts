/**
 * 手机版 UI 状态与导航胶水（视觉基准 prototype/Phone browsing）。
 * 数据读写全部走既有 binding/store/sync 通路；本模块只承载
 * 纯视图本地状态（时间轴过滤、cards tab、月格选中日、年历年份）、
 * 底部 tab/sheet/滑动切页等导航事件，以及断点检测。
 */

import { relNameOf } from '../i18n/index.js';
import * as router from '../router.js';
import * as mcalendar from './mcalendar.js';
import * as store from '../store.js';

export const mobileUi = {
  /** 时间轴「全部 / 已填」过滤 */
  dayCompact: false,
  /** 项目列表分段过滤（[Project-redesign p1]，桌面共用） */
  projFilter: 'all' as 'all' | 'A' | 'B' | 'C',
  /** 项目详情长按多选态（[Project-redesign p3]，key = `${g}:${i}`） */
  multi: { on: false, sel: new Set<string>() },
  /** 0 = 阅读卡，1 = 电影卡 */
  cardsTab: 0 as 0 | 1,
  /** 月格选中日（YYYY-MM-DD），跨月导航时清空 */
  monthSel: null as string | null,
  /** 三年年历当前年（0 = 跟随今年） */
  calYear: 0,
  /** 上一次导航方向（切页动画用，渲染后消费清零） */
  dir: 0,
};

const MQ = '(max-width: 768px)';
let mq: MediaQueryList | null = null;

export function isMobile(): boolean {
  if (typeof window === 'undefined') return false;
  mq ??= window.matchMedia(MQ);
  return mq.matches;
}

export function onMobileChange(cb: (m: boolean) => void): void {
  if (typeof window === 'undefined') return;
  mq ??= window.matchMedia(MQ);
  mq.addEventListener('change', (e) => cb(e.matches));
}

/** 相对日名（原型 relName）：今天/明天/后天/昨天/前天（i18n） */
export function relName(date: string): string {
  return relNameOf(date, store.me()?.today ?? '');
}

/** 周条 / 月格下方的小圆点（已填条数，最多 3 个；占位保持行高一致） */
export const dots = (n: number): string =>
  `<span class="dots">${'<i></i>'.repeat(Math.min(n, 3))}</span>`;

/**
 * 移动端外壳视图标记：渲染路由时写 body[data-mview=<view>]（桌面移除）。
 * styles.css 移动段据此把 calendar/activity/project/settings 四页的
 * 顶栏标题+副题整块水平置中；day/month/yearly/cards/review 维持现状。
 */
export function applyMViewAttr(view: string, mob: boolean): void {
  if (typeof document === 'undefined') return;
  if (mob) document.body.dataset.mview = view;
  else delete document.body.dataset.mview;
}

/* —— 「更多」sheet —— */

export function openMore(): void {
  document.getElementById('moreSheet')?.classList.add('show');
  document.getElementById('moreScrim')?.classList.add('show');
}

export function closeMore(): void {
  document.getElementById('moreSheet')?.classList.remove('show');
  document.getElementById('moreScrim')?.classList.remove('show');
}

/* —— 视图内的移动端本地动作 + 左右滑动切页 —— */

const SHIFT_VIEWS = ['day', 'month', 'yearly', 'cards', 'review'];

export function wireMobileView(viewEl: HTMLElement, rerender: () => void): void {
  viewEl.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!el) return;
    switch (el.dataset.act) {
      case 'day-compact':
        mobileUi.dayCompact = el.dataset.v === '1';
        rerender();
        return;
      case 'cards-tab': {
        const next = Number(el.dataset.v) === 1 ? 1 : 0;
        if (next === mobileUi.cardsTab) return;
        mobileUi.cardsTab = next;
        rerender();
        return;
      }
      case 'cal-year':
        mobileUi.calYear = Number(el.dataset.v) || 0;
        rerender();
        return;
      case 'cal-pick-day': {
        // 三年年历（手机版）：迷你格日期字号小，点中某天后弹出该月放大月历二次确认具体日期 → 日计划
        const k = el.dataset.date ?? '';
        if (k) mcalendar.openDayPicker(k);
        return;
      }
      case 'month-sel': {
        const k = el.dataset.date ?? '';
        if (!k) return;
        mobileUi.monthSel = k;
        const cur = router.currentRoute();
        if (cur.view === 'month' && cur.date && k.slice(0, 7) !== cur.date)
          router.go({ view: 'month', date: k.slice(0, 7) });
        else rerender();
        return;
      }
      case 'goto-view':
        // 跳转由 binding 处理；这里只记 cards 的 tab（review 计数卡片）
        if (el.dataset.tab !== undefined)
          mobileUi.cardsTab = Number(el.dataset.tab) === 1 ? 1 : 0;
        return;
      default:
        return;
    }
  });

  /* 左右滑动切换 日/月/年（编辑中、横向滚动区内不触发；原型 touchstart/touchend） */
  let sw: { x: number; y: number; t: number } | null = null;

  /* [Project-redesign p3] 详情行长按 500ms → 进入多选（勾选态）；点行切换选中。
     [Project-v2 p4] 修复：真机上手指静置必然产生 1~2px 微抖 touchmove，
     旧版「任何 touchmove 立即取消计时器」导致长按永远不生效。
     现在以按下点为锚，位移超过 MLP_SLOP(10px) 才算移动（取消长按），
     微抖不吞计时；纵向大幅滑动（翻页意图）仍即时取消。 */
  let mlp: ReturnType<typeof setTimeout> | null = null;
  let mlpFired = false;
  let mlpStart: { x: number; y: number } | null = null;
  const MLP_SLOP = 10;
  const mlpCancel = (): void => {
    if (mlp) {
      clearTimeout(mlp);
      mlp = null;
    }
    mlpStart = null;
  };
  viewEl.addEventListener(
    'touchstart',
    (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.pd-rowwrap .bullet');
      if (!row || e.touches.length !== 1) return;
      const pt = e.touches[0];
      if (!pt) return;
      mlpCancel();
      mlpFired = false;
      mlpStart = { x: pt.clientX, y: pt.clientY };
      mlp = setTimeout(() => {
        mlpFired = true;
        mobileUi.multi.on = true;
        mobileUi.multi.sel.clear();
        if (row.dataset.g !== undefined && row.dataset.i !== undefined)
          mobileUi.multi.sel.add(`${row.dataset.g}:${row.dataset.i}`);
        rerender();
      }, 500);
    },
    { passive: true },
  );
  viewEl.addEventListener(
    'touchmove',
    (e) => {
      const s = mlpStart;
      const pt = e.touches[0];
      if (
        s &&
        pt &&
        Math.abs(pt.clientX - s.x) <= MLP_SLOP &&
        Math.abs(pt.clientY - s.y) <= MLP_SLOP
      )
        return; // 静置微抖：不取消长按
      mlpCancel();
    },
    { passive: true },
  );
  viewEl.addEventListener('touchend', () => {
    mlpCancel();
    setTimeout(() => {
      mlpFired = false;
    }, 350);
  });
  viewEl.addEventListener('touchcancel', mlpCancel);
  viewEl.addEventListener(
    'click',
    (e) => {
      if (!mobileUi.multi.on) return;
      const t = e.target as HTMLElement;
      if (t.closest('.pd-multibar, [data-act="multi-tick"]')) return;
      const bullet = t.closest<HTMLElement>('.pd-rowwrap .bullet');
      if (!bullet) return;
      e.stopPropagation(); // 拦截 binding 的行内控件动作（capture 先于 binding 冒泡）
      if (mlpFired) return; // 长按刚进入多选：吞掉这次 click
      const key = `${bullet.dataset.g}:${bullet.dataset.i}`;
      if (mobileUi.multi.sel.has(key)) mobileUi.multi.sel.delete(key);
      else mobileUi.multi.sel.add(key);
      rerender();
    },
    true,
  );

  /* [Project-redesign p2] 行左滑：列表行露出「归档」、详情行露出「移组/删除」。
     [Project-v3] 归档列表行右滑露出「删除」（与左滑对称，同一状态机）。 */
  let rowSw: {
    x: number;
    y: number;
    el: HTMLElement;
    dx: number;
    canR: boolean;
  } | null = null;
  viewEl.addEventListener(
    'touchstart',
    (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>(
        '.prow-wrap .prow, .pd-rowwrap .bullet',
      );
      if (e.touches.length !== 1 || !row) {
        rowSw = null;
        return;
      }
      const p = e.touches[0];
      if (!p) return;
      // 右滑动作区只挂在归档列表行（.prow-del 是 .prow 的兄弟节点）
      const canR = !!row.parentElement?.querySelector('.prow-del');
      rowSw = { x: p.clientX, y: p.clientY, el: row, dx: 0, canR };
    },
    { passive: true },
  );
  viewEl.addEventListener(
    'touchmove',
    (e) => {
      const s = rowSw;
      const p = e.touches[0];
      if (!s || !p) return;
      const dx = p.clientX - s.x;
      const dy = p.clientY - s.y;
      if (Math.abs(dy) > Math.abs(dx)) {
        rowSw = null;
        s.el.style.transform = '';
        return;
      }
      s.dx = dx;
      if (dx < -6) s.el.style.transform = `translateX(${Math.max(dx, -124)}px)`;
      else if (s.canR && dx > 6) s.el.style.transform = `translateX(${Math.min(dx, 84)}px)`;
    },
    { passive: true },
  );
  const endRowSwipe = (): void => {
    const s = rowSw;
    rowSw = null;
    if (!s) return;
    s.el.style.transform = '';
    viewEl
      .querySelectorAll('.prow.swiped, .prow.swiped-r, .bullet.swiped')
      .forEach((n) => n.classList.remove('swiped', 'swiped-r'));
    if (s.dx < -56) s.el.classList.add('swiped');
    else if (s.canR && s.dx > 56) s.el.classList.add('swiped-r');
  };
  viewEl.addEventListener('touchend', endRowSwipe);
  viewEl.addEventListener('touchcancel', endRowSwipe);
  // 滑动打开状态下点行：先收起，不触发导航
  viewEl.addEventListener(
    'click',
    (e) => {
      const open = viewEl.querySelector<HTMLElement>(
        '.prow.swiped, .prow.swiped-r, .bullet.swiped',
      );
      if (!open) return;
      const t = e.target as HTMLElement;
      if (
        t.closest(
          '[data-act="archive-project"], [data-act="del-project"], [data-act="move-item"], [data-act="del-pitem"], [data-act="move-to"], [data-act="move-cancel"]',
        )
      )
        return;
      e.stopPropagation();
      open.classList.remove('swiped', 'swiped-r');
    },
    true,
  );
  viewEl.addEventListener(
    'touchstart',
    (e) => {
      const t = e.touches[0];
      if (e.touches.length !== 1 || !t || (e.target as HTMLElement).closest('.chips-scroll')) {
        sw = null;
        return;
      }
      sw = { x: t.clientX, y: t.clientY, t: Date.now() };
    },
    { passive: true },
  );
  viewEl.addEventListener(
    'touchend',
    (e) => {
      const s = sw;
      sw = null;
      const p = e.changedTouches[0];
      if (!s || !p) return;
      const dx = p.clientX - s.x;
      const dy = p.clientY - s.y;
      if (Date.now() - s.t > 600 || Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6)
        return;
      const ae = document.activeElement;
      if (ae && /^(INPUT|TEXTAREA)$/.test(ae.tagName)) return;
      const r = router.currentRoute();
      if (!SHIFT_VIEWS.includes(r.view)) return;
      mobileUi.dir = dx < 0 ? 1 : -1;
      if (r.view === 'month') mobileUi.monthSel = null;
      router.go(router.shift(r, dx < 0 ? 1 : -1));
    },
    { passive: true },
  );
}

/* —— 键盘顶起抽屉（iOS Safari visualViewport，原型 fit()） —— */

export function fitKeyboard(): void {
  if (typeof window === 'undefined') return;
  const vv = window.visualViewport;
  if (!vv) return;
  const fit = (): void => {
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    document.documentElement.style.setProperty('--kb', `${kb}px`);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
}

/* —— 下拉抽屉头部关闭（原型 chatGrab/.chat-head 拖拽） —— */

export function wireChatDrag(close: () => void): void {
  const el = document.getElementById('chat');
  if (!el) return;
  const targets: (HTMLElement | null)[] = [
    document.getElementById('chatGrab'),
    el.querySelector<HTMLElement>('.chat-head'),
  ];
  for (const t of targets) {
    if (!t) continue;
    let y0: number | null = null;
    let dy = 0;
    t.addEventListener(
      'touchstart',
      (e) => {
        if ((e.target as HTMLElement).closest('#closeChat')) return;
        y0 = e.touches[0]?.clientY ?? null;
        dy = 0;
        if (y0 !== null) el.classList.add('dragging');
      },
      { passive: true },
    );
    t.addEventListener(
      'touchmove',
      (e) => {
        if (y0 === null) return;
        dy = Math.max(0, (e.touches[0]?.clientY ?? y0) - y0);
        el.style.transform = `translate(-50%, ${dy}px)`;
      },
      { passive: true },
    );
    const end = (): void => {
      if (y0 === null) return;
      y0 = null;
      el.classList.remove('dragging');
      el.style.transform = '';
      if (dy > 90) close();
    };
    t.addEventListener('touchend', end);
    t.addEventListener('touchcancel', end);
  }
}
