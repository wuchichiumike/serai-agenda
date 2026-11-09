/**
 * hash 路由（docs/06 §2）。parse 与 href 互为逆操作。
 */

export type RouteView =
  | 'day'
  | 'month'
  | 'project'
  | 'yearly'
  | 'cards'
  | 'review'
  | 'calendar'
  | 'activity'
  | 'settings';

export type Route = { view: RouteView; date?: string; id?: string };

const VIEWS: readonly RouteView[] = [
  'day',
  'month',
  'project',
  'yearly',
  'cards',
  'review',
  'calendar',
  'activity',
  'settings',
];

const DATE_VIEWS: readonly RouteView[] = ['day', 'month', 'yearly', 'cards', 'review'];

export function parse(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const parts = raw.split('/').filter((p) => p !== '');
  const view = parts[0] as RouteView | undefined;
  if (!view || !VIEWS.includes(view)) return { view: 'day' };
  const arg = parts[1];
  if (view === 'project') return arg ? { view, id: arg } : { view };
  if (DATE_VIEWS.includes(view)) return arg ? { view, date: arg } : { view };
  return { view };
}

export function href(r: Route): string {
  if (r.view === 'project') return r.id ? `#/project/${r.id}` : '#/project';
  if (DATE_VIEWS.includes(r.view)) {
    return r.date ? `#/${r.view}/${r.date}` : `#/${r.view}`;
  }
  return `#/${r.view}`;
}

export function go(r: Route, opts: { replace?: boolean } = {}): void {
  const h = href(r);
  if (typeof window === 'undefined') return;
  if (h === window.location.hash) {
    // 同址跳转也要刷新（如「今天」按钮）
    notify();
    return;
  }
  if (opts.replace) window.location.replace(h);
  else window.location.hash = h;
}

let current: Route = { view: 'day' };
let onChangeCb: ((r: Route) => void) | null = null;

function notify(): void {
  onChangeCb?.(current);
}

export function currentRoute(): Route {
  return current;
}

/** main.ts 规范化默认日期后同步 current（配合 history.replaceState 使用） */
export function setRoute(r: Route): void {
  current = r;
}

export function start(onChange: (r: Route) => void): void {
  onChangeCb = onChange;
  window.addEventListener('hashchange', () => {
    current = parse(window.location.hash);
    onChange(current);
  });
  current = parse(window.location.hash);
  onChange(current);
}

/** 步进规则与 prototype 的 shift() 一致（docs/06 §2） */
export function shift(r: Route, n: number): Route {
  if (r.view === 'day' && r.date) {
    const [y, m, d] = r.date.split('-').map(Number) as [number, number, number];
    const x = new Date(Date.UTC(y, m - 1, d + n));
    return {
      view: 'day',
      date: `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`,
    };
  }
  if (r.view === 'month' && r.date) {
    const [y, m] = r.date.split('-').map(Number) as [number, number];
    const total = y * 12 + (m - 1) + n;
    return {
      view: 'month',
      date: `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`,
    };
  }
  if ((r.view === 'yearly' || r.view === 'cards' || r.view === 'review') && r.date) {
    return { view: r.view, date: String(Number(r.date) + n) };
  }
  return r;
}

/** 跳到某天并让指定小时行闪烁（prototype 的 goDay，docs/06 §7 apply 后用） */
let pendingFlash: number[] = [];

export function goDay(date: string, flashHours: number[] = []): void {
  pendingFlash = flashHours;
  go({ view: 'day', date });
}

export function takeFlash(): number[] {
  const f = pendingFlash;
  pendingFlash = [];
  return f;
}
