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
import type { MeResponse } from '@serai-agenda/shared/views';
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

function shellHtml(): string {
  return `
<div class="app chat-open" id="app">
  <aside class="nav">
    <div class="brand">
      <div class="brand-mark">◇</div>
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
    <section class="view" id="view"></section>
  </main>

  <aside class="chat" id="chat">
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

async function renderRoute(raw: router.Route): Promise<void> {
  const r = normalize(raw);
  if (r !== raw) {
    // 补全默认日期到地址栏（不产生历史记录，不触发 hashchange）
    history.replaceState(null, '', router.href(r));
    router.setRoute(r);
  }
  const view = viewEl;
  if (!view) return;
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
        : await {
            day: dayView,
            month: monthView,
            project: projectView,
            yearly: yearlyView,
            cards: cardsView,
            review: reviewView,
            calendar: calendarView,
          }[r.view].render(r);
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
  router.start((r) => void renderRoute(r));
  store.connectEvents();
  chat.mount();
  status.mount();
}

if (typeof window !== 'undefined') {
  window.addEventListener(api.UNAUTHORIZED_EVENT, () => showLogin());
  void boot();
}
