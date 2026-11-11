/**
 * [MonthUx-sync] 需求②③ 单测：
 * - ②「有新的修改」手动刷新提示彻底移除：7 目录无 shell.staleHint，main.ts 源码无残留；
 * - ③ 保存失败 banner：真实 sync 状态机（mock api）驱动 ui/savebanner.ts——
 *   网络失败进 offline → 顶部 banner 显示（文案含「未能保存，自动重试」语义）；
 *   退避重试成功回 saved → 自动隐藏；4xx error 不弹 banner（toast + 回滚沿用既有行为）；
 *   mount 幂等；status.offlineBanner 七目录齐全。
 * mock 模式抄 sync.test.ts（api/store/toast 桩 + ApiError hoisted 类身份）。
 */

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SyncNS from '../src/sync.js';
import type * as BannerNS from '../src/ui/savebanner.js';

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

describe('savebanner（需求③：offline 保存失败 banner）', () => {
  it('mount 建立顶部 banner，saved 态不显示', async () => {
    const { banner } = await fresh();
    banner.mount();
    const node = el();
    expect(node).toBeTruthy();
    expect(node!.className).toBe('save-banner');
    expect(node!.getAttribute('role')).toBe('status');
  });

  it('网络失败进 offline → banner 显示，文案含「未能保存 / 自动重试」语义', async () => {
    const { sync, banner } = await fresh();
    banner.mount();
    post.mockRejectedValueOnce(new Error('net down'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    const node = el()!;
    expect(node.className).toBe('save-banner show');
    expect(node.textContent).toContain('未能保存');
    expect(node.textContent).toContain('自动重试');
  });

  it('退避重试成功回 saved → banner 自动隐藏', async () => {
    const { sync, banner } = await fresh();
    banner.mount();
    post.mockRejectedValueOnce(new Error('net down'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(el()!.className).toBe('save-banner show');
    await vi.advanceTimersByTimeAsync(1100); // 1s 退避后自动重试成功
    expect(el()!.className).toBe('save-banner');
  });

  it('4xx：不弹 banner（既有 toast + 回滚不变）', async () => {
    const { sync, banner } = await fresh();
    banner.mount();
    const { toast } = await import('../src/ui/toast.js');
    const { invalidate } = await import('../src/store.js');
    post.mockRejectedValue(new ApiErrorCtor('ValidationError', 400, '校验失败'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', coalesceKey: 'slots:2026-11-09/9', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(toast).toHaveBeenCalledWith('校验失败');
    expect(invalidate).toHaveBeenCalledWith(['day:2026-11-09']);
    expect(el()!.className).toBe('save-banner'); // error 态不显示 banner
    await vi.advanceTimersByTimeAsync(60_000);
    expect(el()!.className).toBe('save-banner');
  });

  it('mount 幂等：重复调用不产生第二个 banner 节点', async () => {
    const { banner } = await fresh();
    banner.mount();
    banner.mount();
    expect(document.querySelectorAll('#saveBanner').length).toBe(1);
  });

  it('R6：重试发起转 saving（在途未确认）banner 保持显示，flush 确认 saved 才隐藏', async () => {
    const { sync, banner } = await fresh();
    banner.mount();
    let resolvePost: (v: unknown) => void = () => {};
    post.mockRejectedValueOnce(new Error('net down'));
    post.mockImplementationOnce(() => new Promise((r) => { resolvePost = r; }));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(el()!.className).toBe('save-banner show'); // offline
    await vi.advanceTimersByTimeAsync(1000); // 1s 退避后重试发起 → saving
    expect(post).toHaveBeenCalledTimes(2);
    expect(el()!.className).toBe('save-banner show'); // 在途未确认：不提前隐藏
    resolvePost(OK);
    await vi.advanceTimersByTimeAsync(0);
    expect(el()!.className).toBe('save-banner'); // 确认落库才隐藏
  });

  it('R6：离线期间新输入（saving）与重复失败均保持显示', async () => {
    const { sync, banner } = await fresh();
    banner.mount();
    post.mockRejectedValue(new Error('net down'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(el()!.className).toBe('save-banner show'); // offline
    sync.enqueue({ ...OP, hour: 10 } as never, { scope: 'day:2026-11-09', debounceMs: 0 });
    expect(el()!.className).toBe('save-banner show'); // 新输入 → saving，未确认保持
    await vi.advanceTimersByTimeAsync(0); // 入队即时续发 → 再失败
    expect(post).toHaveBeenCalledTimes(2);
    expect(el()!.className).toBe('save-banner show');
    await vi.advanceTimersByTimeAsync(2000); // 2s 退避 → 再失败
    expect(post).toHaveBeenCalledTimes(3);
    expect(el()!.className).toBe('save-banner show');
  });

  it('R6：正常保存路径（saving→saved）banner 全程不闪现', async () => {
    const { sync, banner } = await fresh();
    banner.mount();
    const seen: string[] = [];
    sync.onStatus(() => seen.push(el()!.className));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0); // saving → saved
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((c) => !c.includes('show'))).toBe(true);
    expect(el()!.className).toBe('save-banner');
  });

  it('R6：offline 后重试遇 4xx（明确非重试终态，已回滚）→ 清除未确认态并隐藏', async () => {
    const { sync, banner } = await fresh();
    banner.mount();
    post.mockRejectedValueOnce(new Error('net down'));
    post.mockRejectedValueOnce(new ApiErrorCtor('ValidationError', 400, '校验失败'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', coalesceKey: 'slots:2026-11-09/9', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(el()!.className).toBe('save-banner show');
    await vi.advanceTimersByTimeAsync(1000); // 重试 → 4xx
    expect(el()!.className).toBe('save-banner');
    const { toast } = await import('../src/ui/toast.js');
    expect(toast).toHaveBeenCalledWith('校验失败'); // 既有 4xx 行为不变
  });

  it('R6：hasUnconfirmedWrites 派生态与 banner 显隐一致（saved 起 false，offline true，确认清）', async () => {
    const { sync } = await fresh();
    expect(sync.hasUnconfirmedWrites()).toBe(false);
    post.mockRejectedValue(new Error('net down'));
    sync.enqueue(OP, { scope: 'day:2026-11-09', debounceMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.hasUnconfirmedWrites()).toBe(true);
    post.mockRejectedValueOnce(new ApiErrorCtor('Conflict', 409, '冲突'));
    await vi.advanceTimersByTimeAsync(60_000); // 退避链最终 4xx
    expect(sync.hasUnconfirmedWrites()).toBe(false);
  });
});

describe('staleHint 移除（需求②）+ 新 key 七目录齐全（需求③）', () => {
  it('7 目录均无 shell.staleHint，均有非空 status.offlineBanner', async () => {
    vi.resetModules();
    const { CATALOGS } = await import('../src/i18n/index.js');
    for (const [code, cat] of Object.entries(CATALOGS)) {
      expect(cat, code).not.toHaveProperty('shell.staleHint');
      expect(cat['status.offlineBanner'], code).toBeTruthy();
    }
  });

  it('main.ts 源码无 showStaleHint / 刷新提示残留', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    // vitest 以仓库根为 cwd（根 vitest.config.ts include */test/**）
    const src = fs.readFileSync(path.resolve(process.cwd(), 'web/src/main.ts'), 'utf8');
    expect(src).not.toContain('showStaleHint');
    expect(src).not.toContain('staleHint');
    expect(src).not.toContain('点击' + '刷新');
    expect(src).toContain('makeInvalidateHandler');
    expect(src).toContain('savebanner.mount()');
  });
});
