/**
 * 写入队列：防抖、合并、重试（docs/06 §3）。
 * opts 在文档签名 { coalesceKey, debounceMs } 之外多带 scope（缓存失效用）。
 */

import type { Op } from '@serai-agenda/shared/ops';
import type { ApplyOpsResponse } from '@serai-agenda/shared/views';
import * as api from './api.js';
import { ApiError } from './api.js';
import { t } from './i18n/index.js';
import { noteConfirmedWrite, viewMutator } from './refresh.js';
import * as store from './store.js';
import { toast } from './ui/toast.js';

export type Status = 'saved' | 'saving' | 'offline' | 'error';

type QueueItem = {
  op: Op;
  coalesceKey?: string;
  scope: string;
  dueAt: number;
};

const queue: QueueItem[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let sending = false;
let inflight: Promise<void> | null = null;
let retryDelay = 1000;
let status: Status = 'saved';

const listeners = new Set<(s: Status) => void>();

/**
 * [MonthUx-fixR456] R6：「存在未确认写入」派生态。
 * 网络失败/5xx 进 offline（退避重试中）置真并持续为真——期间任何 saving
 * （重试发起、用户新输入）都不清除；直到某次 flush 成功（saved 确认落库）
 * 或明确非重试终态（4xx 已 toast+回滚 / 401 批次废弃）才清除。
 * banner（ui/savebanner.ts）依此显隐，重试未确认期间不再提前隐藏。
 */
let unconfirmedWrites = false;
const unconfListeners = new Set<() => void>();

function setUnconfirmedWrites(v: boolean): void {
  if (unconfirmedWrites === v) return;
  unconfirmedWrites = v;
  for (const fn of [...unconfListeners]) fn();
}

export function hasUnconfirmedWrites(): boolean {
  return unconfirmedWrites;
}

export function onUnconfirmedWrites(fn: () => void): () => void {
  unconfListeners.add(fn);
  fn();
  return () => unconfListeners.delete(fn);
}

/** 自己发出的 change，SSE 过滤用（保留最近 200 条，docs/06 §3） */
export const ownChanges = new Set<string>();

function remember(id: string): void {
  ownChanges.add(id);
  while (ownChanges.size > 200) {
    const first = ownChanges.values().next();
    if (first.done) break;
    ownChanges.delete(first.value);
  }
}

function setStatus(s: Status): void {
  status = s;
  for (const fn of [...listeners]) fn(s);
}

export function onStatus(fn: (s: Status) => void): () => void {
  listeners.add(fn);
  fn(status);
  return () => listeners.delete(fn);
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function arm(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!queue.length || sending) return;
  const due = Math.min(...queue.map((q) => q.dueAt));
  timer = setTimeout(() => void flush(), Math.max(0, due - now()));
}

export function enqueue(
  op: Op,
  opts: { coalesceKey?: string; debounceMs?: number; scope: string },
): void {
  const debounceMs = opts.debounceMs ?? 0;
  const dueAt = now() + debounceMs;
  if (opts.coalesceKey) {
    const i = queue.findIndex((q) => q.coalesceKey === opts.coalesceKey);
    if (i >= 0) {
      // 防抖窗口内同一个 coalesceKey 只保留最后一个 Op
      queue[i] = { op, coalesceKey: opts.coalesceKey, scope: opts.scope, dueAt };
      arm();
      setStatus('saving'); // 有未落库的编辑（含防抖等待期）
      return;
    }
  }
  queue.push({ op, coalesceKey: opts.coalesceKey, scope: opts.scope, dueAt });
  arm();
  setStatus('saving');
}

export function flush(opts: { keepalive?: boolean } = {}): Promise<void> {
  if (sending && inflight) return inflight.then(() => flush(opts));
  if (!queue.length) return Promise.resolve();
  inflight = doFlush(opts).finally(() => {
    inflight = null;
  });
  return inflight;
}

/**
 * [MonthUx-fixR16] 写入成功回执登记（确认台账）：逐 op 提取绝对字符串值字段
 * （恰一个才登记，避免多字段 op 的键歧义），按 coalesceKey（服务端字段键）
 * 记入 refresh 台账——挂在回执上、不依赖缓存对象在场，缓存退休期的确认同样
 * 入账，杜绝「confirmed 快照实为乐观旧值」的退化基底。
 */
const CONFIRMED_VALUE_FIELDS = [
  'text',
  'name',
  'note',
  'title',
  'author',
  'city',
  'sentence',
  'moments',
  'grid',
  'summary',
  'goals',
  'income',
  'expense',
  'balance',
  'saving',
] as const;

function registerConfirmedWrites(batch: QueueItem[]): void {
  for (const b of batch) {
    if (!b.coalesceKey) continue;
    const op = b.op as unknown as { op: string } & Record<string, unknown>;
    const fields = CONFIRMED_VALUE_FIELDS.filter((k) => typeof op[k] === 'string');
    if (fields.length === 1) {
      noteConfirmedWrite(b.scope, b.coalesceKey, op[fields[0]!] as string, viewMutator(op));
    }
  }
}

async function doFlush(opts: { keepalive?: boolean }): Promise<void> {
  const batch = queue.splice(0, queue.length);
  const keys = [...new Set(batch.map((b) => b.coalesceKey))];
  const coalesceKey = keys.length === 1 ? keys[0] : undefined;
  sending = true;
  setStatus('saving');
  let terminal: Status | null = null;
  try {
    const res = await api.post<ApplyOpsResponse>(
      'api/ops',
      { ops: batch.map((b) => b.op), coalesceKey },
      { keepalive: opts.keepalive },
    );
    if (res.changeId) remember(res.changeId);
    retryDelay = 1000;
    registerConfirmedWrites(batch); // [MonthUx-fixR16] 回执确认登记（先于状态跃迁）
    setUnconfirmedWrites(false); // [MonthUx-fixR456] R6：确认落库，清除未确认态
    terminal = 'saved';
  } catch (e) {
    const err = e instanceof ApiError ? e : null;
    if (!err || err.code === 'Network' || err.status >= 500) {
      // 网络错误：指数退避重试（1s、2s、4s，最长 30s），状态 offline
      queue.unshift(...batch);
      setUnconfirmedWrites(true); // [MonthUx-fixR456] R6：存在未确认写入，直至 saved 确认
      terminal = 'offline';
      const delay = retryDelay;
      retryDelay = Math.min(retryDelay * 2, 30000);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void flush(), delay);
      return;
    }
    if (err.status === 401) {
      // agenda:unauthorized 已派发，main 会切登录页；批次废弃，无未确认可言
      setUnconfirmedWrites(false);
      return;
    }
    // 4xx：不重试；toast 服务端 message；回滚到服务端状态
    setUnconfirmedWrites(false); // [MonthUx-fixR456] R6：明确非重试终态（已回滚），清除
    terminal = 'error';
    toast(err.message || t('toast.saveFailed'));
    store.invalidate([...new Set(batch.map((b) => b.scope))]);
  } finally {
    sending = false;
    // offline 时不 arm（重试行 dueAt 已过期会绕过指数退避），由退避定时器续发
    if (terminal !== 'offline') arm();
    // offline/error 优先呈现（重试行留在队列，由退避定时器续发）；
    // saved 时若期间又有新编辑入队，则继续显示 saving
    if (terminal) setStatus(terminal === 'saved' && queue.length ? 'saving' : terminal);
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush({ keepalive: true });
  });
  window.addEventListener('pagehide', () => void flush({ keepalive: true }));
}
