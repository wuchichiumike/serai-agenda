/**
 * [MonthUx-sync] 多设备自动刷新（需求④，docs/06 §3）+ [MonthUx-fixR456] 焦点/draft 分层。
 *
 * SSE change → store.invalidate(scopes) 后当前视图自动重渲染：
 * - 焦点在被失效 scope 的输入框内 → 先等 sync.flush() 把未落库的编辑发出去，
 *   再重渲染；
 * - 其余情况沿用 affectsRoute 判定，受影响即重渲染。
 * 不提供手动刷新入口（原「有新的修改」提示已删除，需求②）。
 *
 * [MonthUx-fixR456] R4：焦点/光标恢复与 draft 覆盖拆成两层（restoreFocus）——
 * 干净聚焦字段采用服务端新值（远端更新不被旧值遮住），脏字段按最新 draft
 * 恢复（慢 GET 迟到的旧快照不得盖掉未落库输入）；渲染代号（renderToken，
 * main.ts）使 invalidate 期间落地的高架旧响应作废。
 * [MonthUx-fixR10] draft 清除绑定字段修订确认（confirmDrafts，main.ts 订阅
 * sync 'saved' 回执）——落库成功的编辑不再以陈旧 draft 永久遮蔽后续远端更新。
 * [MonthUx-fixR14] 确认代号 confirmGen 与编辑修订号解耦：每次确认回执恰 +1，
 * store.load 读取戳记 confirmGen、落地严格比较——先键入后发请求的反向竞态
 * （R13 水位同值漏判）不再发生。
 * [MonthUx-fixR15] 登记值 confirmedScopeValues（scope → 最近确认写入快照）：
 * 封顶终态兜底显示随每次确认更新，不攥缓存旧对象引用。
 */

import { addDays, parseYmd, weekdaySundayFirst } from '@serai-agenda/shared/dates';
import type { Route } from './router.js';

/* —— 路由 → scope 归一化（R5）—— */

/**
 * 月视图标准键：与 views/month.ts 的 monthKeyOf 同一标准（YYYY-MM，
 * 接受 YYYY-MM-DD 入参取前 7 位——年历 goto-month 传整日期）。
 */
export function monthKeyOf(date: string | undefined): string {
  return (date ?? '').slice(0, 7);
}

export function routeScopes(r: Route): string[] {
  switch (r.view) {
    case 'day':
      return r.date ? [`day:${r.date}`] : [];
    case 'month': {
      const k = monthKeyOf(r.date);
      return k ? [`month:${k}`] : [];
    }
    case 'yearly':
    case 'cards':
    case 'review':
      return r.date ? [`year:${r.date}`] : [];
    case 'project':
      return r.id
        ? [`project:${r.id}`, 'projects', 'projects:archived']
        : ['projects', 'projects:archived'];
    case 'calendar':
      return ['calendar:marks'];
    case 'activity':
      return ['changes'];
    case 'settings':
      return [];
  }
}

export function affectsRoute(r: Route, scopes: string[]): boolean {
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

/* —— 焦点 / draft 两层恢复（R4）—— */

export interface FocusInfo {
  bind: string;
  value: string;
  start: number;
  end: number;
}

/**
 * 脏字段登记：data-bind → 用户最新输入 + 编辑修订号（委托 input 监听写入，
 * noteInput 每次键入递增全局修订序列）。清除只认「字段修订确认」：
 * - 落库回执确认（confirmDrafts）：sync 状态到 'saved' = 队列排空且服务端
 *   接受——此刻已记录的 draft 修订全部落库 → 清除；确认窗口内的新键入使
 *   成功时队列非空、状态停在 saving 不发回执 → 最新 draft 不被吞（[MonthUx-fixR10]）；
 * - 相等确认（restoreFocus）：重渲染时服务端值 == draft → 已确认 → 清除。
 * 未确认的 draft 继续覆盖渲染值——旧快照/迟到响应盖不掉未落库的编辑；
 * 已确认的 draft 必须清除——不得永久遮蔽后续远端更新（R10）。
 */
const drafts = new Map<string, { value: string; rev: number }>();
let revSeq = 0;
/**
 * [MonthUx-fixR14] 成功确认代号：与编辑修订号（revSeq）解耦的独立计数器，
 * 每次「flush 确认落库」（confirmDrafts 回执）恰 +1。store.load 在请求起点
 * 记录读取时的 confirmGen，落地时比较——当前值严格大于读取戳 ⇒ 期间发生过
 * 确认写入，快照必旧 ⇒ 作废 + 有界重取（R13）。严格 > 保证「读取后无确认
 * 写入」的正常响应同值不误伤；R14 反向竞态（先键入后发请求：编辑 rev 与
 * 确认水位同值）因两计数解耦不再漏判。
 */
let confirmGen = 0;

export function noteInput(bind: string, value: string): void {
  drafts.set(bind, { value, rev: ++revSeq });
}

/** 当前成功确认代号（读请求起点打戳用） */
export function currentConfirmGen(): number {
  return confirmGen;
}

/**
 * [MonthUx-fixR15] 登记值：scope → 最近确认写入的解析结果快照。
 * 由 store 的确认路径同步更新（patchLocal 乐观确认、fresh 响应提交），与缓存
 * 对象生命周期解耦——invalidate 退休缓存对象不影响登记值，且每次确认都刷新，
 * 不再出现「lastGood 攥住首块缓存的旧引用、后续确认 2/3 进不去」。
 * 重取封顶终态解析登记值；快照深拷贝与后续原地变更隔离。
 */
const confirmedScopeValues = new Map<string, unknown>();

export function noteConfirmedScope(scope: string, value: unknown): void {
  try {
    confirmedScopeValues.set(scope, structuredClone(value));
  } catch {
    confirmedScopeValues.set(scope, value); // 不可克隆值：退化为引用登记
  }
}

export function confirmedScopeValue<T>(scope: string): T | undefined {
  return confirmedScopeValues.get(scope) as T | undefined;
}

/**
 * 修订确认回执（main.ts 在 sync 状态 'saved' 时调用）。只清除「本次确认时刻
 * 之前」记录的修订（rev ≤ 水位）；单线程下二者等价，水位写法显式承载语义：
 * 确认时若已有更新修订（键入发生在回执之后），那属于下一批未确认写入，不清。
 * 同时推进确认代号（恰 +1）供 store 过期读判定。
 */
export function confirmDrafts(): void {
  const watermark = revSeq;
  for (const [bind, d] of [...drafts]) {
    if (d.rev <= watermark) drafts.delete(bind);
  }
  confirmGen += 1; // [MonthUx-fixR14]
}

export function hasDraft(bind: string): boolean {
  return drafts.has(bind);
}

function editableActive(): HTMLInputElement | HTMLTextAreaElement | null {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
}

/** 渲染前记录焦点输入框（data-bind + 值 + 光标） */
export function captureFocus(): FocusInfo | null {
  const el = editableActive();
  if (el) {
    const bind = el.dataset.bind;
    if (bind)
      return { bind, value: el.value, start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0 };
  }
  return null;
}

function setSel(
  el: HTMLInputElement | HTMLTextAreaElement,
  start: number,
  end: number,
): void {
  try {
    el.setSelectionRange(start, end);
  } catch {
    /* date 等类型不支持 selection */
  }
}

/**
 * 渲染后恢复。两层语义（R4）：
 * 1. 脏字段（draft 存在）：按最新 draft 覆盖渲染值，光标置 draft 末尾；
 *    服务端值 == draft（编辑已确认落库）时清除 draft，光标按捕获位置精确恢复。
 * 2. 干净字段（无 draft）：服务端新值 ≠ 捕获值说明远端更新过该字段——采用
 *    服务端值（不再回放旧值遮住远端），光标移到末尾；值未变则精确恢复光标。
 * data-bind 精确匹配：远端删行后元素不存在即放弃，绝不把旧输入写进其他绑定。
 */
export function restoreFocus(root: HTMLElement, f: FocusInfo | null): void {
  if (!f) return;
  const sel = `[data-bind="${(window.CSS && CSS.escape && CSS.escape(f.bind)) || f.bind.replace(/"/g, '\\"')}"]`;
  const el = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel);
  if (!el) return;
  const draft = drafts.get(f.bind);
  if (draft !== undefined) {
    if (el.value === draft.value) {
      drafts.delete(f.bind); // 相等确认落库：draft 让位给正常恢复路径
      el.focus();
      setSel(el, f.start, f.end);
    } else {
      el.value = draft.value; // 未确认：最新输入覆盖旧快照
      el.focus();
      setSel(el, draft.value.length, draft.value.length);
    }
    return;
  }
  if (el.value !== f.value) {
    // 干净聚焦 + 服务端值已变（远端更新）：采用服务端值
    el.focus();
    const n = el.value.length;
    setSel(el, n, n);
    return;
  }
  el.focus();
  setSel(el, f.start, f.end);
}

/* —— 失效 → 自动重渲染调度 —— */

export interface RefreshDeps {
  /** 当前路由（重渲染时刻重新取——flush 期间用户可能已导航） */
  currentRoute: () => Route;
  /** 重渲染当前视图 */
  renderRoute: (r: Route) => void;
  /** 落库未保存的编辑（sync.flush；网络失败时其自身退避重试，不抛错） */
  flush: () => Promise<void>;
  /** 焦点输入框的 data-scope（无焦点 / 非绑定控件 → null） */
  focusedScope: () => string | null;
  /** 失效 scope 是否影响当前路由视图 */
  affectsRoute: (r: Route, scopes: string[]) => boolean;
}

/** 生成 store.onInvalidate 的处理器（依赖注入，供单测替换） */
export function makeInvalidateHandler(deps: RefreshDeps): (scopes: string[]) => void {
  const rerenderIfAffected = (scopes: string[]): void => {
    const r = deps.currentRoute();
    if (deps.affectsRoute(r, scopes)) deps.renderRoute(r);
  };
  return (scopes) => {
    const focusScope = deps.focusedScope();
    if (focusScope && scopes.includes(focusScope)) {
      // 正在输入的框其 scope 被别的来源改了：编辑先落库，再自动重渲染；
      // flush 失败（offline 退避期）同样重渲染——draft 层保住输入中的文字
      const done = (): void => rerenderIfAffected(scopes);
      void deps.flush().then(done, done);
      return;
    }
    rerenderIfAffected(scopes);
  };
}
