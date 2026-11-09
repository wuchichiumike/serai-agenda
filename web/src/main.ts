/**
 * 启动（docs/06 §2）：embed 检测 → /api/auth/me → 登录页 / 挂载外壳 →
 * router.start(render) → store.connectEvents() → chat.mount() → status.mount()。
 */

import './styles.css';

import {
  addDays,
  parseYmd,
  weekdaySundayFirst,
} from '@serai-agenda/shared/dates';
import type { MeResponse, ProjectBrief } from '@serai-agenda/shared/views';
import * as api from './api.js';
import * as binding from './binding.js';
import * as embed from './embed.js';
import * as login from './login.js';
import * as activity from './panels/activity.js';
import * as chat from './panels/chat.js';
import * as router from './router.js';
import * as store from './store.js';
import * as status from './ui/status.js';
import { viewSkeleton } from './ui/skeleton.js';
import * as mobile from './ui/mobile.js';
import { WD_CN, esc } from './ui/widgets.js';
import * as calendarView from './views/calendar.js';
import * as cardsView from './views/cards.js';
import * as dayView from './views/day.js';
import * as monthView from './views/month.js';
import * as projectView from './views/project.js';
import * as reviewView from './views/review.js';
import * as yearlyView from './views/yearly.js';

const TITLES: Record<router.RouteView, string> = {
  day: 'DATE 日计划',
  month: 'Monthly Plan',
  project: 'Project',
  yearly: 'Yearly Plan',
  cards: '阅读卡 / 电影卡',
  review: 'This Year',
  calendar: '三年年历 2026—2028',
  activity: '最近修改',
};

/** 手机版顶栏标题（Phone browsing TITLES；day/month 用日期做主标题） */
const MOBILE_TITLES: Record<router.RouteView, string> = {
  day: '',
  month: '',
  project: 'Project',
  yearly: '年计划',
  cards: '阅读 / 电影',
  review: 'This Year',
  calendar: '三年年历',
  activity: '最近修改',
};

/** 手机版视图模板（views/*.ts 的 renderMobile；桌面 render 原样保留） */
const MOBILE_VIEWS: Record<
  Exclude<router.RouteView, 'activity'>,
  { render: (r: router.Route) => Promise<string> }
> = {
  day: { render: (r) => dayView.renderMobile(r) },
  month: { render: (r) => monthView.renderMobile(r) },
  project: { render: (r) => projectView.renderMobile(r) },
  yearly: { render: (r) => yearlyView.renderMobile(r) },
  cards: { render: (r) => cardsView.renderMobile(r) },
  review: { render: (r) => reviewView.renderMobile(r) },
  calendar: { render: (r) => calendarView.renderMobile(r) },
};

function shellHtml(): string {
  return `
<div class="app chat-open" id="app">
  <aside class="nav">
    <div class="brand">
      <img class="brand-mark brand-logo" src="logo.jpg" alt="SerAI" width="40" height="40">
      <div>
        <div class="brand-name">SerAI Agenda</div>
        <div class="brand-sub">个人日程手账</div>
      </div>
    </div>
    <nav id="navList">
      <button data-view="day" class="active"><span class="ico">☼</span>DATE 日计划</button>
      <button data-view="month"><span class="ico">▦</span>Monthly Plan</button>
      <button data-view="project"><span class="ico">◈</span>Project</button>
      <button data-view="yearly"><span class="ico">✦</span>Yearly Plan</button>
      <button data-view="cards"><span class="ico">❒</span>阅读 / 电影</button>
      <button data-view="review"><span class="ico">✎</span>This Year</button>
      <button data-view="calendar"><span class="ico">◫</span>三年年历</button>
    </nav>
    <div class="nav-foot">
      <button class="ghost small" id="activityBtn" style="width:100%">◷ 最近修改</button>
      <button class="ghost small logout-btn" id="logoutBtn" style="width:100%;margin-top:6px">退出登录</button>
    </div>
  </aside>

  <main class="main">
    <header class="topbar">
      <div class="crumbs" id="crumbs"></div>
      <div class="top-actions">
        <span class="save-status" id="saveStatus"></span>
        <button class="ghost" id="prevBtn">‹</button>
        <button class="ghost" id="todayBtn">今天</button>
        <button class="ghost" id="nextBtn">›</button>
        <button class="primary" id="toggleChat">✦ Agent</button>
      </div>
    </header>
    <header class="m-topbar" id="mTopbar">
      <button class="nav-btn" id="mPrevBtn" aria-label="上一个">‹</button>
      <div class="m-crumbs" id="mCrumbs">
        <div class="crumbs-t" id="mCrumbsT"></div>
        <div class="crumbs-s" id="mCrumbsS"></div>
        <input type="date" id="mDatePick" aria-label="选择日期">
      </div>
      <button class="nav-btn" id="mNextBtn" aria-label="下一个">›</button>
      <button class="today-btn" id="mTodayBtn">今天</button>
    </header>
    <section class="view" id="view"></section>
  </main>

  <aside class="chat" id="chat">
    <div class="grabber" id="chatGrab"></div>
    <header class="chat-head">
      <div>
        <div class="chat-title">日程助手</div>
        <div class="chat-sub">用自然语言修改日程，确认后才写入</div>
      </div>
      <button class="ghost small" id="closeChat">✕</button>
    </header>
    <div class="chat-body" id="chatBody"></div>
    <div class="chips" id="chips"></div>
    <form class="chat-input" id="chatForm">
      <textarea id="chatText" rows="2" placeholder="例如：明天下午3点和导师开会；把今天9点的事移到10点"></textarea>
      <button class="primary" type="submit">发送</button>
    </form>
  </aside>

  <button class="fab" id="mFab" aria-label="打开日程助手">✦</button>

  <nav class="tabbar" id="mTabbar">
    <button data-view="day"><span class="ico">☼</span><span>日计划</span></button>
    <button data-view="month"><span class="ico">▦</span><span>月计划</span></button>
    <button data-view="project"><span class="ico">◈</span><span>项目</span></button>
    <button data-view="yearly"><span class="ico">✦</span><span>年计划</span></button>
    <button data-view="more"><span class="ico">⋯</span><span>更多</span></button>
  </nav>
</div>
<div class="scrim chat-scrim" id="chatScrim"></div>
<div class="scrim" id="moreScrim"></div>
<div class="sheet-pop" id="moreSheet">
  <div class="grabber"></div>
  <div class="more-head"><img class="more-logo" src="logo.jpg" alt="SerAI" width="32" height="32"><span>SerAI Agenda</span></div>
  <div class="more-list">
    <button data-view="cards"><span class="ico">❒</span><span><b>阅读 / 电影</b><small>阅读卡、电影卡</small></span><span class="go">›</span></button>
    <button data-view="review"><span class="ico">✎</span><span><b>This Year</b><small>年度回顾与自动统计</small></span><span class="go">›</span></button>
    <button data-view="calendar"><span class="ico">◫</span><span><b>三年年历</b><small>2026 — 2028</small></span><span class="go">›</span></button>
    <button data-view="activity"><span class="ico">◷</span><span><b>最近修改</b><small>变更历史与撤销</small></span><span class="go">›</span></button>
  </div>
</div>
<div class="toast" id="toast"></div>`;
}

let viewEl: HTMLElement | null = null;
let renderToken = 0;

function normalize(r: router.Route): router.Route {
  const today = store.me()?.today ?? '';
  if (r.view === 'day' && !r.date) return { view: r.view, date: today };
  if (r.view === 'month' && !r.date) return { view: r.view, date: today.slice(0, 7) };
  if ((r.view === 'yearly' || r.view === 'cards' || r.view === 'review') && !r.date)
    return { view: r.view, date: today.slice(0, 4) };
  return r;
}

interface FocusInfo {
  bind: string;
  value: string;
  start: number;
  end: number;
}

function captureFocus(): FocusInfo | null {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const bind = el.dataset.bind;
    if (bind)
      return { bind, value: el.value, start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0 };
  }
  return null;
}

function restoreFocus(root: HTMLElement, f: FocusInfo | null): void {
  if (!f) return;
  const sel = `[data-bind="${(window.CSS && CSS.escape && CSS.escape(f.bind)) || f.bind.replace(/"/g, '\\"')}"]`;
  const el = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel);
  if (!el) return;
  el.focus();
  el.value = f.value; // 保留正在输入的内容
  try {
    el.setSelectionRange(f.start, f.end);
  } catch {
    /* date 等类型不支持 selection */
  }
}

function showStaleHint(el: HTMLElement): void {
  const parent = el.parentElement;
  if (!parent || parent.querySelector('.stale-hint')) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'stale-hint';
  b.textContent = '有新的修改，点击刷新';
  b.addEventListener('click', () => {
    b.remove();
    void renderRoute(router.currentRoute());
  });
  parent.appendChild(b);
}

function affectsRoute(r: router.Route, scopes: string[]): boolean {
  if (r.view === 'activity') return true;
  if (r.view === 'calendar') return scopes.some((s) => s.startsWith('day:'));
  if (r.view === 'day' && r.date) {
    const p = parseYmd(r.date);
    if (p) {
      const dow = weekdaySundayFirst(p.year, p.month, p.day);
      const sun = addDays(r.date, -dow) ?? r.date;
      const sat = addDays(sun, 6) ?? sun;
      for (const s of scopes) {
        if (s.startsWith('day:')) {
          const d = s.slice(4);
          if (sun <= d && d <= sat) return true;
        }
      }
    }
  }
  const own = routeScopes(r);
  return scopes.some((s) => own.includes(s));
}

function routeScopes(r: router.Route): string[] {
  switch (r.view) {
    case 'day':
      return r.date ? [`day:${r.date}`] : [];
    case 'month':
      return r.date ? [`month:${r.date}`] : [];
    case 'yearly':
    case 'cards':
    case 'review':
      return r.date ? [`year:${r.date}`] : [];
    case 'project':
      return r.id ? [`project:${r.id}`, 'projects'] : ['projects'];
    case 'calendar':
      return ['calendar:marks'];
    case 'activity':
      return ['changes'];
  }
}

async function renderRoute(raw: router.Route, isNav = false): Promise<void> {
  const r = normalize(raw);
  if (r !== raw) {
    // 补全默认日期到地址栏（不产生历史记录，不触发 hashchange）
    history.replaceState(null, '', router.href(r));
    router.setRoute(r);
  }
  const view = viewEl;
  if (!view) return;
  const mob = mobile.isMobile();
  const token = ++renderToken;
  const focus = captureFocus();
  const skel = setTimeout(() => {
    if (renderToken === token) view.innerHTML = viewSkeleton(r.view);
  }, 150);
  let html: string;
  try {
    html =
      r.view === 'activity'
        ? await activity.render()
        : await (mob ? MOBILE_VIEWS : {
            day: dayView,
            month: monthView,
            project: projectView,
            yearly: yearlyView,
            cards: cardsView,
            review: reviewView,
            calendar: calendarView,
          })[r.view].render(r);
  } catch (e) {
    clearTimeout(skel);
    if (renderToken !== token) return;
    view.innerHTML = `<div class="sheet muted">${esc(binding.errMsg(e))}</div>`;
    return;
  }
  if (renderToken !== token) return;
  clearTimeout(skel);
  view.innerHTML = html;
  restoreFocus(view, focus);
  if (r.view === 'activity') activity.afterRender(view);

  // 面包屑与导航状态（prototype render()）
  const crumbs = document.getElementById('crumbs');
  const sub =
    r.view === 'day' && r.date
      ? (() => {
          const p = parseYmd(r.date);
          return p ? `周${WD_CN[weekdaySundayFirst(p.year, p.month, p.day)]}` : '';
        })()
      : r.view === 'month' && r.date
        ? `${r.date.slice(0, 4)} 年 ${Number(r.date.slice(5, 7))} 月`
        : r.view === 'yearly' || r.view === 'cards' || r.view === 'review'
          ? (r.date ?? '')
          : '';
  if (crumbs) crumbs.innerHTML = `${TITLES[r.view]}<small>${esc(sub)}</small>`;
  document.querySelectorAll<HTMLElement>('#navList button, #activityBtn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === r.view || (b.id === 'activityBtn' && r.view === 'activity'));
  });
  const nav = ['day', 'month', 'yearly', 'cards', 'review'].includes(r.view);
  for (const id of ['prevBtn', 'nextBtn', 'todayBtn']) {
    const el = document.getElementById(id);
    if (el) el.style.visibility = nav ? 'visible' : 'hidden';
  }

  // goDay 的闪烁行
  for (const h of router.takeFlash()) {
    const el = view.querySelector<HTMLElement>(`.hour[data-hour="${h}"]`);
    if (el) {
      el.classList.add('flash');
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  // 手机版顶栏 / tab bar / 切页动画 / 当前小时定位
  if (mob) updateMobileChrome(r);
  if (mob && isNav) {
    const dir = mobile.mobileUi.dir;
    mobile.mobileUi.dir = 0;
    if (dir) {
      view.classList.remove('swipe-l', 'swipe-r');
      void view.offsetWidth;
      view.classList.add(dir > 0 ? 'swipe-l' : 'swipe-r');
    }
    if (r.view === 'day')
      view.querySelector<HTMLElement>('.hour.now')?.scrollIntoView({ block: 'center' });
  }
}

/** 手机版顶栏标题/日期选择/今天按钮 + tab bar 与 more sheet 的选中态（原型 render()） */
function updateMobileChrome(r: router.Route): void {
  let title = MOBILE_TITLES[r.view];
  let sub = '';
  if (r.view === 'day' && r.date) {
    const p = parseYmd(r.date);
    if (p) {
      title = `${p.month}月${p.day}日`;
      sub = `${p.year} · 周${WD_CN[weekdaySundayFirst(p.year, p.month, p.day)]}`;
    }
  } else if (r.view === 'month' && r.date) {
    title = `${r.date.slice(0, 4)}年${Number(r.date.slice(5, 7))}月`;
    sub = 'MONTHLY PLAN';
  } else if (r.view === 'yearly' || r.view === 'cards' || r.view === 'review') {
    sub = r.date ?? '';
  } else if (r.view === 'project') {
    const list = store.peek<ProjectBrief[]>('projects');
    sub = list ? `${list.length} 个项目` : '';
  } else if (r.view === 'calendar') {
    sub = '2026 — 2028';
  }
  const t = document.getElementById('mCrumbsT');
  const s = document.getElementById('mCrumbsS');
  if (t) t.textContent = title;
  if (s) s.textContent = sub;
  document.getElementById('mCrumbs')?.classList.toggle('pickable', r.view === 'day' || r.view === 'month');
  const pick = document.getElementById('mDatePick');
  if (pick instanceof HTMLInputElement) {
    if (r.view === 'day' && r.date) pick.value = r.date;
    else if (r.view === 'month' && r.date) pick.value = `${r.date}-01`;
    else if (r.date && r.date.length === 4) pick.value = `${r.date}-01-01`;
  }
  const todayBtn = document.getElementById('mTodayBtn');
  if (todayBtn)
    todayBtn.textContent = r.view === 'day' ? '今天' : r.view === 'month' ? '本月' : '今年';
  document
    .getElementById('mTopbar')
    ?.classList.toggle('no-nav', !['day', 'month', 'yearly', 'cards', 'review'].includes(r.view));
  const tab = ['cards', 'review', 'calendar', 'activity'].includes(r.view) ? 'more' : r.view;
  document.querySelectorAll<HTMLElement>('#mTabbar button').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === tab);
  });
  document.querySelectorAll<HTMLElement>('#moreSheet .more-list button').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === r.view);
  });
}

function todayRoute(r: router.Route): router.Route {
  const t = store.me()?.today ?? '';
  switch (r.view) {
    case 'day':
      return { view: 'day', date: t };
    case 'month':
      return { view: 'month', date: t.slice(0, 7) };
    case 'yearly':
    case 'cards':
    case 'review':
      return { view: r.view, date: t.slice(0, 4) };
    default:
      return r;
  }
}

function mobileShift(n: number): void {
  mobile.mobileUi.dir = n;
  const r = router.currentRoute();
  if (r.view === 'month') mobile.mobileUi.monthSel = null;
  router.go(router.shift(r, n));
}

function mountShell(): void {
  const root = document.getElementById('root');
  if (!root) return;
  root.innerHTML = shellHtml();
  viewEl = document.getElementById('view');

  document.querySelector('.nav')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-view]');
    if (b?.dataset.view)
      router.go({ view: b.dataset.view as router.RouteView });
  });
  document.getElementById('activityBtn')?.addEventListener('click', () => {
    router.go({ view: 'activity' });
  });
  document.getElementById('prevBtn')?.addEventListener('click', () => {
    router.go(router.shift(router.currentRoute(), -1));
  });
  document.getElementById('nextBtn')?.addEventListener('click', () => {
    router.go(router.shift(router.currentRoute(), 1));
  });
  document.getElementById('todayBtn')?.addEventListener('click', () => {
    router.go(todayRoute(router.currentRoute()));
  });
  document.getElementById('toggleChat')?.addEventListener('click', () => {
    chat.toggleOpen();
  });
  document.getElementById('closeChat')?.addEventListener('click', () => {
    chat.setOpen(false);
  });
  document.getElementById('logoutBtn')?.addEventListener('click', () => {
    void api.post<void>('api/auth/logout', {}).finally(() => showLogin());
  });

  if (viewEl) binding.wire(viewEl);
  binding.setRerender(() => void renderRoute(router.currentRoute()));

  /* —— 手机版外壳：顶栏导航 / tab bar / FAB / 更多 sheet / 滑动切页 —— */
  if (viewEl) mobile.wireMobileView(viewEl, () => void renderRoute(router.currentRoute()));
  document.getElementById('mPrevBtn')?.addEventListener('click', () => mobileShift(-1));
  document.getElementById('mNextBtn')?.addEventListener('click', () => mobileShift(1));
  document.getElementById('mTodayBtn')?.addEventListener('click', () => {
    mobile.mobileUi.monthSel = null;
    router.go(todayRoute(router.currentRoute()));
  });
  document.getElementById('mDatePick')?.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (!el.value) return;
    mobile.mobileUi.monthSel = el.value;
    const r = router.currentRoute();
    if (r.view === 'month') router.go({ view: 'month', date: el.value.slice(0, 7) });
    else router.go({ view: 'day', date: el.value });
  });
  document.getElementById('mFab')?.addEventListener('click', () => chat.setOpen(true));
  document.getElementById('chatScrim')?.addEventListener('click', () => chat.setOpen(false));
  document.getElementById('moreScrim')?.addEventListener('click', () => mobile.closeMore());
  document.getElementById('mTabbar')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-view]');
    if (!b?.dataset.view) return;
    if (b.dataset.view === 'more') {
      mobile.openMore();
      return;
    }
    if (b.dataset.view === router.currentRoute().view) {
      window.scrollTo({ top: 0 }); // 同 tab 再点 = 回顶（原型 setView 行为）
      return;
    }
    router.go({ view: b.dataset.view as router.RouteView });
  });
  document.querySelector('#moreSheet .more-list')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-view]');
    if (!b?.dataset.view) return;
    mobile.closeMore();
    router.go({ view: b.dataset.view as router.RouteView });
  });
  mobile.wireChatDrag(() => chat.setOpen(false));
  mobile.fitKeyboard();
  // 手机默认收起助手（桌面默认展开）；跨过断点时收起 sheet 并按新模板重渲染
  if (mobile.isMobile()) chat.setOpen(false);
  mobile.onMobileChange((m) => {
    if (m) {
      chat.setOpen(false);
      mobile.closeMore();
    }
    void renderRoute(router.currentRoute(), true);
  });
  store.onInvalidate((scopes) => {
    const act = document.activeElement;
    const focusScope =
      act instanceof HTMLElement ? (act.dataset.scope ?? null) : null;
    if (focusScope && scopes.includes(focusScope)) {
      // 正在输入的框：不打断输入，旁边显示「有新的修改，点击刷新」
      if (act instanceof HTMLElement) showStaleHint(act);
      return;
    }
    if (affectsRoute(router.currentRoute(), scopes))
      void renderRoute(router.currentRoute());
  });
}

function showLogin(): void {
  store.disconnectEvents();
  store.onInvalidate(null);
  viewEl = null;
  login.mount(() => void boot());
}

async function boot(): Promise<void> {
  if (embed.detect()) document.body.classList.add('embed');
  const me = await api.get<MeResponse>('/api/auth/me').catch(() => null);
  if (!me) {
    login.mount(() => void boot());
    return;
  }
  store.setMe(me);
  mountShell();
  router.start((r) => void renderRoute(r, true));
  store.connectEvents();
  chat.mount();
  status.mount();
}

if (typeof window !== 'undefined') {
  window.addEventListener(api.UNAUTHORIZED_EVENT, () => showLogin());
  void boot();
}
