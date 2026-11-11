/**
 * 读缓存 + 乐观更新 + SSE 失效（docs/06 §3）。
 * 缓存键就是 scope 字符串（00 §术语）；同一 scope 的并发请求去重。
 */

import type {
  ChangeEvent,
  DayBrief,
  DayView,
  MeResponse,
  MonthView,
  Project,
  ProjectBrief,
  YearView,
} from '@serai-agenda/shared/views';
import { CALENDAR_YEARS } from '@serai-agenda/shared/limits';
import * as api from './api.js';
import {
  confirmedFieldMutations,
  confirmedScopeValue,
  currentConfirmGen,
  noteConfirmedScope,
  pruneConfirmedLedger,
} from './refresh.js';
import * as sync from './sync.js';

const cache = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();

let meValue: MeResponse | null = null;
let invalidateCb: ((scopes: string[]) => void) | null = null;
let eventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let closed = false;

export function setMe(me: MeResponse): void {
  meValue = me;
}

export function me(): MeResponse | null {
  return meValue;
}

/** 当前时区的小时（当前小时高亮用，D16：按 TZ_NAME，不用浏览器时区） */
export function nowHour(): number {
  if (!meValue) return -1;
  const h = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: meValue.tz,
      hour: '2-digit',
      hour12: false,
    }).format(new Date()),
  );
  return Number.isInteger(h) ? h : -1;
}

/** [MonthUx-fixR13] 过期读作废后的有界重取次数（防连续确认写入下的无限循环） */
const STALE_REFETCH_MAX = 2;
/** [MonthUx-fixR14] 安全过期终态的延后重验间隔（单次，重入由集合守卫） */
const REVALIDATE_MS = 3000;
/** [MonthUx-fixR17] 无登记封顶的快频重验间隔（首屏宁等重验，窗口越短越好） */
const REVALIDATE_FAST_MS = 300;
/** [MonthUx-fixR17] 连续封顶轮次上限（有界防环；到顶末位兜底显示，避免永久无数据） */
const STALE_TERMINAL_ROUNDS_MAX = 3;
/** scope → 连续无登记封顶轮次（提交即清零） */
const staleTerminalRounds = new Map<string, number>();
/** 已安排延后重验的 scope（单次守卫） */
const revalidating = new Set<string>();

/**
 * [MonthUx-fixR15] 重验成功 → 与 SSE change 相同的通知路径（invalidateCb →
 * main 的 makeInvalidateHandler → affectsRoute 命中即重渲染），UI 自愈。
 * 不删缓存（值已提交，渲染走缓存命中，不发新请求 → 不再进作废链，防环）；
 * 无回调（未挂外壳/测试）时静默。
 */
function notifyRevalidated(scope: string): void {
  invalidateCb?.([scope]);
}

function load<T>(
  scope: string,
  fetcher: () => Promise<T>,
  attempt = 0,
  notify = false,
): Promise<T> {
  const hit = cache.get(scope);
  if (hit !== undefined) return Promise.resolve(hit as T);
  const fly = inflight.get(scope);
  if (fly) return fly as Promise<T>;
  // [MonthUx-fixR14] 请求起点记录当时的成功确认代号（与编辑修订号解耦）；
  // 落地时当前代号严格大于读取戳 ⇒ 期间发生过确认写入，快照必旧 ⇒ 作废重取；
  // 同值不误伤「读取后无确认写入」的正常响应。
  const readGen = currentConfirmGen();
  const p = fetcher().then(
    (v) => {
      inflight.delete(scope);
      if (currentConfirmGen() > readGen) {
        if (attempt < STALE_REFETCH_MAX) {
          return load(scope, fetcher, attempt + 1, notify);
        }
        // [MonthUx-fixR15] 安全过期终态：不写缓存（迟到旧响应一律进不来）、
        // 解析「登记值」——scope 键的最近确认快照 + [MonthUx-fixR16] 台账重放
        // （回执确认的字段值重放到快照，封顶解析 = 最新确认，非乐观旧值；
        // 焦点丢失场景 restoreFocus 不运行，终态解析必须独立生效）。
        const base = confirmedScopeValue<T>(scope);
        if (base !== undefined) {
          const view = structuredClone(base) as Record<string, unknown>;
          for (const mut of confirmedFieldMutations(scope)) {
            try {
              mut(view);
            } catch {
              /* 字段形状不符（结构变更期）：跳过重放，重验落地对账 */
            }
          }
          staleTerminalRounds.delete(scope);
          scheduleRevalidate(scope, fetcher, REVALIDATE_MS); // 快照路径：常规 3s 重验
          return view as T;
        }
        // [MonthUx-fixR17] 无登记封顶（scope 从未成功落地）：已判旧快照绝不
        // resolve 进渲染链（「宁等重验」契约）——解析 null（视图读取即崩，由
        // renderRoute 既有 catch 落到提示 sheet，非白屏、非旧数据），并安排
        // 快频重验（300ms，成功走 R15 通知链自愈）。有界防环：连续 3 轮封顶
        // 仍无登记 → 末位兜底 resolve 本次响应（契约允许「从未落地过」边界
        // 显示已判旧值 + 继续自然重取，避免永久无数据），不再排重验。
        const rounds = (staleTerminalRounds.get(scope) ?? 0) + 1;
        staleTerminalRounds.set(scope, rounds);
        if (rounds >= STALE_TERMINAL_ROUNDS_MAX) {
          staleTerminalRounds.delete(scope);
          return v;
        }
        scheduleRevalidate(scope, fetcher, REVALIDATE_FAST_MS);
        return null as unknown as T;
      }
      cache.set(scope, v);
      noteConfirmedScope(scope, v); // 提交即登记（含重验成功）
      staleTerminalRounds.delete(scope); // 落地成功 → 轮次清零
      // [MonthUx-fixR16] fresh 提交 = 服务端真相落地（含全部此前确认写入）→
      // 剪枝该 scope 台账，台账绝不遮蔽后续远端更新（防 R10 类回归）。
      pruneConfirmedLedger(scope);
      if (notify) notifyRevalidated(scope);
      return v;
    },
    (e: unknown) => {
      inflight.delete(scope);
      throw e;
    },
  );
  inflight.set(scope, p);
  return p;
}

function scheduleRevalidate<T>(scope: string, fetcher: () => Promise<T>, delay: number): void {
  if (revalidating.has(scope)) return;
  revalidating.add(scope);
  setTimeout(() => {
    revalidating.delete(scope);
    // notify：重验成功提交后走 invalidate→重渲染路径（与 SSE change 同）自愈 UI
    void load(scope, fetcher, 0, true).catch(() => {
      /* 重验失败静默：下次读取/invalidate 自然再取 */
    });
  }, delay);
}

export function day(date: string): Promise<DayView> {
  return load(`day:${date}`, () => api.get<DayView>(`api/days/${date}`));
}

export function days(from: string, to: string): Promise<DayBrief[]> {
  return load(`days:${from}/${to}`, () =>
    api.get<DayBrief[]>(`api/days?from=${from}&to=${to}`),
  );
}

export function month(m: string): Promise<MonthView> {
  return load(`month:${m}`, () => api.get<MonthView>(`api/months/${m}`));
}

export function year(y: number): Promise<YearView> {
  return load(`year:${y}`, () => api.get<YearView>(`api/years/${y}`));
}

export function projects(): Promise<ProjectBrief[]> {
  return load('projects', () => api.get<ProjectBrief[]>('api/projects'));
}

/** [Project-redesign p2] 归档组（软删行）：GET /api/projects?archived=1 */
export function projectsArchived(): Promise<ProjectBrief[]> {
  return load('projects:archived', () =>
    api.get<ProjectBrief[]>('api/projects?archived=1'),
  );
}

export function project(id: string): Promise<Project> {
  return load(`project:${id}`, () => api.get<Project>(`api/projects/${id}`));
}

/** 年历标记（2026-01-01 — 2028-12-31，只请求一次） */
export function marks(): Promise<Set<string>> {
  const from = `${CALENDAR_YEARS[0]}-01-01`;
  const to = `${CALENDAR_YEARS[CALENDAR_YEARS.length - 1]}-12-31`;
  return load('calendar:marks', () =>
    api
      .get<{ dates: string[] }>(`api/calendar/marks?from=${from}&to=${to}`)
      .then((r) => new Set(r.dates)),
  );
}

export function peek<T>(scope: string): T | undefined {
  const v = cache.get(scope);
  return v === undefined ? undefined : (v as T);
}

/** 乐观更新：缓存里有该 scope 时原地修改 */
export function patchLocal<T>(scope: string, mutate: (v: T) => void): void {
  const hit = cache.get(scope);
  if (hit !== undefined) {
    mutate(hit as T);
    // [MonthUx-fixR15] 确认路径登记：本地已确认值随每次乐观写入刷新为快照，
    // 之后缓存对象被 invalidate 退休也不影响登记值（封顶终态解析用）。
    noteConfirmedScope(scope, hit);
  }
}

/** 删除缓存；当前视图受影响时由 main 注册的回调触发重新渲染 */
export function invalidate(scopes: string[]): void {
  for (const s of scopes) {
    cache.delete(s);
    // [Project-redesign p2] projects 失效连带归档组（服务端 scope 只有 'projects'）
    if (s === 'projects') cache.delete('projects:archived');
    if (s.startsWith('day:')) {
      // 日数据变化影响周条/月格区间缓存和年历标记
      const d = s.slice(4);
      cache.delete('calendar:marks');
      for (const k of [...cache.keys()]) {
        if (!k.startsWith('days:')) continue;
        const [from, to] = k.slice(5).split('/');
        if (from && to && from <= d && d <= to) cache.delete(k);
      }
    }
  }
  invalidateCb?.(scopes);
}

export function onInvalidate(fn: ((scopes: string[]) => void) | null): void {
  invalidateCb = fn;
}

/** SSE：change 事件 → 跳过自己的 changeId，其余 invalidate；断线 3 秒重连 */
export function connectEvents(): void {
  closed = false;
  open();
}

function open(): void {
  if (closed || typeof window === 'undefined' || typeof EventSource === 'undefined') return;
  eventSource = new EventSource('api/events');
  eventSource.addEventListener('change', (ev: MessageEvent<string>) => {
    let data: ChangeEvent;
    try {
      data = JSON.parse(ev.data) as ChangeEvent;
    } catch {
      return;
    }
    if (sync.ownChanges.has(data.changeId)) return;
    invalidate(data.scopes);
  });
  eventSource.onopen = () => {
    retryReset();
  };
  eventSource.onerror = () => {
    eventSource?.close();
    eventSource = null;
    if (!closed) reconnectTimer = setTimeout(open, 3000);
  };
}

function retryReset(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

export function disconnectEvents(): void {
  closed = true;
  retryReset();
  eventSource?.close();
  eventSource = null;
}
