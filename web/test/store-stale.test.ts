/**
 * [MonthUx-fixR13] store.load 读取修订 × 确认写入水位 单测：
 * - 已确认写入（confirmDrafts 回执，模拟 sync 'saved'）之后才落地的更早
 *   起点慢 GET → 响应作废不入缓存 + 有界重取，await 方拿到最新值；
 * - 正常路径（读取期间无确认写入）零额外重取；
 * - 有界：持续确认写入场景最多 STALE_REFETCH_MAX(2) 次重取即收敛（不死循环）；
 * - 防 R10 回归：确认回执照常清除 draft（非永久保留实现）。
 * 真实 store/refresh 模块；mock api。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as StoreNS from '../src/store.js';
import type * as RefreshNS from '../src/refresh.js';

type StoreMod = typeof StoreNS;
type RefreshMod = typeof RefreshNS;

const get = vi.fn();
vi.mock('../src/api.js', () => ({
  get: (...a: unknown[]) => get(...(a as [string])),
  post: vi.fn(),
  del: vi.fn(),
  UNAUTHORIZED_EVENT: 'agenda:unauthorized',
  ApiError: class ApiError extends Error {
    code = '';
    status = 0;
    details = {};
  },
}));

type Day = { date: string; slots: Record<string, string> };
const dayAt = (text: string): Day => ({
  date: '2026-11-09',
  grid: '',
  summary: '',
  mood: null,
  weather: null,
  slots: { '9': text },
} as Day);

async function fresh(): Promise<{ store: StoreMod; refresh: RefreshMod }> {
  vi.resetModules();
  get.mockReset();
  const store = await import('../src/store.js');
  const refresh = await import('../src/refresh.js');
  return { store, refresh };
}

beforeEach(() => {
  get.mockReset();
});

describe('store 读取修订水印（R13）', () => {
  it('确认写入后落地的更早起点慢 GET → 作废不入缓存 + 有界重取最新值', async () => {
    const { store, refresh } = await fresh();
    get.mockResolvedValueOnce(dayAt('v1'));
    const first = await store.day('2026-11-09');
    expect(first.slots['9']).toBe('v1');

    store.invalidate(['day:2026-11-09']);
    let resolveLate: (v: unknown) => void = () => {};
    get.mockImplementationOnce(() => new Promise((r) => { resolveLate = r; })); // GET#2 起点 rev=0
    const p2 = store.day('2026-11-09');
    refresh.noteInput('slot:2026-11-09:9', 'typed'); // 键入 rev=1
    refresh.confirmDrafts(); // saved 回执：确认写入水位 → 1
    get.mockResolvedValueOnce(dayAt('v2-confirmed')); // 重取的响应（服务端新值）
    resolveLate(dayAt('old-snapshot')); // 迟到旧快照落地

    const v = await p2;
    expect(v.slots['9']).toBe('v2-confirmed'); // await 方拿到重取值
    expect(get).toHaveBeenCalledTimes(3); // 首读 + 迟到 + 1 次重取
    expect(store.peek<Day>('day:2026-11-09')!.slots['9']).toBe('v2-confirmed'); // 缓存未被旧快照污染
  });

  it('正常路径（读取期间无确认写入）不触发额外重取', async () => {
    const { store, refresh } = await fresh();
    get.mockResolvedValue(dayAt('a'));
    await store.day('2026-11-09');
    store.invalidate(['day:2026-11-09']);
    await store.day('2026-11-09');
    expect(get).toHaveBeenCalledTimes(2); // 无第 3 发
    // 未确认键入（无回执）同样不触发作废——draft 层负责保护
    refresh.noteInput('slot:2026-11-09:9', 'typing');
    store.invalidate(['day:2026-11-09']);
    await store.day('2026-11-09');
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('有界重取：持续确认写入下最多 2 次重取即收敛（不死循环）', async () => {
    const { store, refresh } = await fresh();
    get.mockImplementation(async () => {
      refresh.noteInput('slot:2026-11-09:9', 'spin');
      refresh.confirmDrafts(); // 每次落地前水位都推进 → 每次读取都过期
      return dayAt('spin');
    });
    const v = await store.day('2026-11-10');
    expect(v.slots['9']).toBe('spin');
    expect(get).toHaveBeenCalledTimes(3); // 1 + STALE_REFETCH_MAX(2)，封顶接受
  });

  it('防 R10 回归：确认回执清除 draft（非永久保留实现）', async () => {
    const { refresh } = await fresh();
    refresh.noteInput('slot:2026-11-09:9', 'x');
    expect(refresh.hasDraft('slot:2026-11-09:9')).toBe(true);
    refresh.confirmDrafts();
    expect(refresh.hasDraft('slot:2026-11-09:9')).toBe(false);
  });
});
