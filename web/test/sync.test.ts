/**
 * sync 状态机单测（qa t16 补刀，钉死 c698ff6 的连带修复，docs/06 §3）：
 * - 网络失败 → offline；恢复成功后 → saved
 * - 指数退避 1s→2s→4s 不被「重排队列即时 arm」打穿（c698ff6 的 finally 不 arm）
 * - 4xx：不重试 + toast + store.invalidate 回滚
 * - flush 并发调用链式等待在途请求，不双发
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SyncNS from '../src/sync.js';

type SyncMod = typeof SyncNS;

vi.mock('../src/store.js', () => ({
  invalidate: vi.fn(),
  peek: () => undefined,
}));
vi.mock('../src/ui/toast.js', () => ({ toast: vi.fn() }));

const post = vi.fn();
// 稳定类身份（vi.mock 工厂在 resetModules 后重跑，类必须来自 hoisted 单例）
const { ApiErrorCtor } = vi.hoisted(() => {
  class ApiError extends Error {
    code: string;
    status: number;
    details: Record<string, unknown>;
    constructor(code: string, status: number, message: string, details: Record<string, unknown> = {}) {
      super(message);
      this.name = 'ApiError';
      this.code = code;
      this.status = status;
      this.details = details;
    }
  }
  return { ApiErrorCtor: ApiError };
});
vi.mock('../src/api.js', () => ({
  post: (...args: unknown[]) => post(...(args as [string, unknown])),
  get: vi.fn(),
  del: vi.fn(),
  UNAUTHORIZED_EVENT: 'agenda:unauthorized',
  ApiError: ApiErrorCtor,
}));


async function freshSync(): Promise<SyncMod> {
  vi.resetModules();
  return await import('../src/sync.js');
}

const OP = { op: 'slot.set', date: '2026-11-09', hour: 9, text: 'x' } as never;

const OK = { changeId: 'c1', noop: false, scopes: [], summary: '', created: {}, preview: [] };

beforeEach(() => {
  vi.useFakeTimers();
  post.mockReset();
  post.mockResolvedValue(OK); // 默认成功；失败用例显式 mockRejectedValue
});
afterEach(() => {
  vi.useRealTimers(); // 卸载时钟，丢弃上一用例遗留的退避定时器（防跨用例触发）
});

describe('sync 状态机（docs/06 §3 + c698ff6 连带修复）', () => {
  it('网络失败置 offline；1s 退避后自动重试成功 → saved', async () => {
    const sync = await freshSync();
    const statuses: string[] = [];
    sync.onStatus((s) => statuses.push(s));
    post.mockRejectedValueOnce(new Error('net down'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);
    expect(statuses).toContain('offline');

    // 退避 1s：500ms 时不得有第二次请求
    await vi.advanceTimersByTimeAsync(500);
    expect(post).toHaveBeenCalledTimes(1);
    post.mockResolvedValueOnce({ changeId: 'c1', noop: false, scopes: [], summary: '', created: {}, preview: [] });
    await vi.advanceTimersByTimeAsync(600); // t≈1.1s
    expect(post).toHaveBeenCalledTimes(2);
    expect(statuses[statuses.length - 1]).toBe('saved');
    expect(sync.ownChanges.has('c1')).toBe(true);
  });

  it('连续失败退避 1s→2s，不被即时重试打穿（重排行不 arm）', async () => {
    const sync = await freshSync();
    post.mockRejectedValue(new Error('net down'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1); // t=0
    await vi.advanceTimersByTimeAsync(999);
    expect(post).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(post).toHaveBeenCalledTimes(2); // t=1s
    await vi.advanceTimersByTimeAsync(1999);
    expect(post).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(post).toHaveBeenCalledTimes(3); // t=3s（+2s 退避）
  });

  it('4xx：不重试、toast、invalidate 回滚，状态 error', async () => {
    const sync = await freshSync();
    const store = await import('../src/store.js');
    const { toast } = await import('../src/ui/toast.js');
    const api = await import('../src/api.js');
    const statuses: string[] = [];
    sync.onStatus((s) => statuses.push(s));
    post.mockRejectedValue(new api.ApiError('ValidationError', 400, '校验失败'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', coalesceKey: 'slots:2026-11-09/9', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith('校验失败');
    expect(store.invalidate).toHaveBeenCalledWith(['day:2026-11-09']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(post).toHaveBeenCalledTimes(1); // 永不自动重试
    expect(statuses[statuses.length - 1]).toBe('error');
  });

  it('flush 并发链式等待：在途期间第二个 flush 不双发，完成后排空', async () => {
    const sync = await freshSync();
    let resolvePost: (v: unknown) => void = () => {};
    post.mockImplementationOnce(() => new Promise((r) => { resolvePost = r; }));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    const f1 = sync.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);
    sync.enqueue({ ...OP, hour: 10 } as never, { scope: 'day:2026-11-09', debounceMs: 0 });
    const f2 = sync.flush(); // 在途 → 链式等待
    resolvePost({ changeId: 'c1', noop: false, scopes: [], summary: '', created: {}, preview: [] });
    await Promise.all([f1, f2]);
    expect(post).toHaveBeenCalledTimes(2); // 第二笔经链式 flush 发出，非并发双发
    expect(post.mock.calls[1]![1]).toMatchObject({ ops: [{ hour: 10 }] });
  });

  it('成功后队列又有新编辑 → 状态保持 saving（c698ff6 finally 语义）', async () => {
    const sync = await freshSync();
    const statuses: string[] = [];
    sync.onStatus((s) => statuses.push(s));
    let resolvePost: (v: unknown) => void = () => {};
    post.mockImplementationOnce(() => new Promise((r) => { resolvePost = r; }));
    // debounce 400：arm 定时器在 t=400 才触发，避免显式 flush 的链式 drain
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 400 });
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(0);
    void sync.flush(); // 强制落盘第一笔（在途）
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);
    sync.enqueue({ ...OP, hour: 11 } as never, { scope: 'day:2026-11-09', debounceMs: 4000 });
    resolvePost(OK);
    await vi.advanceTimersByTimeAsync(0);
    // 成功收尾：队列仍有 op2（dueAt 未来）→ 显示 saving 而非 saved
    expect(statuses[statuses.length - 1]).toBe('saving');
  });
});
