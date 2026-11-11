/**
 * [MonthUx-sync] 需求③ 保存失败 banner 单测。
 * [MonthUx-clean C3] 显隐规则抽出纯函数 shouldShow 表驱动直测；
 * 另保留 1 例真实 sync 状态机（mock api）驱动的端到端：
 * 网络失败进 offline → banner 显示 → 退避重试成功回 saved → 自动隐藏。
 * mock 模式抄 sync.test.ts（api/store/toast 桩 + ApiError hoisted 类身份）。
 */

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SyncNS from '../src/sync.js';
import type * as BannerNS from '../src/ui/savebanner.js';
import { shouldShow } from '../src/ui/savebanner.js';

type SyncMod = typeof SyncNS;
type BannerMod = typeof BannerNS;

vi.mock('../src/store.js', () => ({
  invalidate: vi.fn(),
  peek: () => undefined,
}));
vi.mock('../src/ui/toast.js', () => ({ toast: vi.fn() }));

const post = vi.fn();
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

const OP = { op: 'slot.set', date: '2026-11-09', hour: 9, text: 'x' } as never;
const OK = { changeId: 'c1', noop: false, scopes: [], summary: '', created: {}, preview: [] };

async function fresh(): Promise<{ sync: SyncMod; banner: BannerMod }> {
  vi.resetModules();
  document.body.innerHTML = '';
  const sync = await import('../src/sync.js');
  const banner = await import('../src/ui/savebanner.js');
  return { sync, banner };
}

function el(): HTMLElement | null {
  return document.getElementById('saveBanner');
}

beforeEach(() => {
  vi.useFakeTimers();
  post.mockReset();
  post.mockResolvedValue(OK);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('shouldShow（banner 显隐规则，纯函数）', () => {
  it.each([
    ['offline', true], // 网络失败退避重试期 → 显示
    ['saved', false], // 保存成功 → 隐藏
    ['saving', false], // 进行中不打扰
    ['error', false], // 4xx 走 toast + 回滚，不弹 banner
  ] as const)('%s → %s', (status, expected) => {
    expect(shouldShow(status)).toBe(expected);
  });
});

describe('savebanner（需求③：offline banner 端到端）', () => {
  it('网络失败进 offline → banner 显示；退避重试成功回 saved → 自动隐藏', async () => {
    const { sync, banner } = await fresh();
    banner.mount();
    const node = el();
    expect(node).toBeTruthy();
    expect(node!.className).toBe('save-banner'); // saved 初始不显示
    expect(node!.getAttribute('role')).toBe('status');
    post.mockRejectedValueOnce(new Error('net down'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(el()!.className).toBe('save-banner show');
    expect(el()!.textContent).toContain('未能保存');
    expect(el()!.textContent).toContain('自动重试');
    await vi.advanceTimersByTimeAsync(1100); // 1s 退避后自动重试成功
    expect(el()!.className).toBe('save-banner');
  });
});
