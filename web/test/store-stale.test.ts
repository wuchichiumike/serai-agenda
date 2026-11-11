// @vitest-environment happy-dom
/**
 * [MonthUx-fixR13] store.load 读取修订 × 确认写入水位 单测：
 * - 已确认写入（confirmDrafts 回执，模拟 sync 'saved'）之后才落地的更早
 *   起点慢 GET → 响应作废不入缓存 + 有界重取，await 方拿到最新值；
 * - 正常路径（读取期间无确认写入）零额外重取；
 * - [MonthUx-fixR14] 有界 + 安全过期终态：封顶后不写缓存、解析为本地已确认值
 *   （lastGood）、安排单次延后重验；连续判旧的迟到响应零污染；
 * - [MonthUx-fixR14] confirmGen 与编辑修订解耦（每次确认回执恰 +1，严格 > 判定，
 *   先键入后发请求的反向竞态不再同值漏判）；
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
  post: vi.fn(async () => ({
    changeId: 'c1',
    noop: false,
    scopes: [],
    summary: '',
    created: {},
    preview: [],
  })),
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

  it('有界收敛 + 安全过期终态（R14）：封顶不写缓存、保留本地已确认值、延后单次重验', async () => {
    vi.useFakeTimers();
    try {
      const { store, refresh } = await fresh();
      get.mockImplementation(async () => {
        refresh.noteInput('slot:2026-11-09:9', 'spin');
        refresh.confirmDrafts(); // 每次落地前都有新确认写入 → 每次读取都判旧
        return dayAt('spin');
      });
      const v = await store.day('2026-11-10');
      expect(v).toBeNull(); // [MonthUx-fixR17] 无登记封顶：已判旧响应不进渲染链
      expect(get).toHaveBeenCalledTimes(3); // 1 + STALE_REFETCH_MAX(2) 后走终态，必收敛
      // 终态安全：判旧响应一律不写缓存
      expect(store.peek<Day>('day:2026-11-10')).toBeUndefined();
      // 快频重验（300ms）：重验时不再有确认写入 → 正常入缓存 + 通知路径
      get.mockImplementation(async () => dayAt('settled'));
      await vi.advanceTimersByTimeAsync(400);
      expect(get).toHaveBeenCalledTimes(4); // 恰一次重验（不循环）
      expect(store.peek<Day>('day:2026-11-10')!.slots['9']).toBe('settled');
    } finally {
      vi.useRealTimers();
    }
  });

  it('终态兜底 = 本地已确认值；第三次迟到旧响应不得污染缓存（R14）', async () => {
    vi.useFakeTimers();
    try {
      const { store, refresh } = await fresh();
      get.mockResolvedValueOnce(dayAt('confirmed-v1'));
      await store.day('2026-11-11'); // 提交 v1（lastGood=confirmed-v1）
      store.invalidate(['day:2026-11-11']);
      // 三次读取全部判旧（每次落地前推进确认代号）
      get.mockImplementation(async () => {
        refresh.noteInput('slot:2026-11-11:9', 'x');
        refresh.confirmDrafts();
        return dayAt('late-old-2');
      });
      const v = await store.day('2026-11-11');
      expect(v.slots['9']).toBe('confirmed-v1'); // 保留本地已确认值，不回迟到快照
      expect(store.peek<Day>('day:2026-11-11')).toBeUndefined(); // 缓存零污染
      // 再迟到的第三条旧响应（新一轮读取）同样不污染
      get.mockImplementation(async () => {
        refresh.noteInput('slot:2026-11-11:9', 'y');
        refresh.confirmDrafts();
        return dayAt('late-old-3');
      });
      const v2 = await store.day('2026-11-11');
      expect(v2.slots['9']).toBe('confirmed-v1');
      expect(store.peek<Day>('day:2026-11-11')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('R16：确认登记挂 sync 回执——缓存退休期（无缓存对象，patchLocal 空转）确认值仍入台账', async () => {
    vi.useFakeTimers();
    try {
    const { refresh } = await fresh();
    const sync = await import('../src/sync.js');
    // 无任何缓存提交（scope 从未 load / 已退休）：写入成功回执直接登记台账
    refresh.setFieldKeyResolver((bind) => (bind === 'habit:2026-11:0:name' ? 'habits:2026-11/0#name' : undefined));
    sync.enqueue(
      { op: 'habit.patch', month: '2026-11', idx: 0, name: 'confirmed-9' } as never,
      { coalesceKey: 'habits:2026-11/0#name', debounceMs: 0, scope: 'month:2026-11' },
    );
    await vi.advanceTimersByTimeAsync(0); // POST 成功回执
    expect(refresh.latestConfirmed('habit:2026-11:0:name', 'stale-base')).toBe('confirmed-9');
    // restoreFocus：无 draft 聚焦字段被退化快照渲染 → 台账覆盖为最新确认
    document.body.innerHTML =
      '<div id="view"><input data-bind="habit:2026-11:0:name" value="confirmed-1"></div>';
    const el = document.querySelector<HTMLInputElement>('[data-bind="habit:2026-11:0:name"]')!;
    el.focus();
    const f = refresh.captureFocus();
    el.value = 'confirmed-1'; // 模拟退化快照重渲染
    refresh.restoreFocus(document.getElementById('view')!, f);
    expect(el.value).toBe('confirmed-9'); // 不回退化基底，续输从最新确认起
    } finally {
      vi.useRealTimers();
    }
  });

  it('R16：fresh 提交剪枝台账——确认登记不遮蔽后续远端更新（防 R10 回归）', async () => {
    vi.useFakeTimers();
    try {
    const { store, refresh } = await fresh();
    refresh.setFieldKeyResolver(() => 'slots:2026-11-09/9');
    const sync = await import('../src/sync.js');
    sync.enqueue(
      { op: 'slot.set', date: '2026-11-09', hour: 9, text: 'mine' } as never,
      { coalesceKey: 'slots:2026-11-09/9', debounceMs: 0, scope: 'day:2026-11-09' },
    );
    await vi.advanceTimersByTimeAsync(0); // 回执 → 台账 mine
    expect(refresh.latestConfirmed('slot:2026-11-09:9', 'x')).toBe('mine');
    get.mockResolvedValue(dayAt('remote-new'));
    await store.day('2026-11-09'); // fresh 提交（服务端真相含 mine 之后的远端值）
    expect(refresh.latestConfirmed('slot:2026-11-09:9', 'x')).toBeUndefined(); // 剪枝
    } finally {
      vi.useRealTimers();
    }
  });

  it('R17（qa 收编·读层）：无登记首 scope 连续 3 判旧封顶 → resolve 非已判旧快照（宁等重验）', async () => {
    const { store, refresh } = await fresh();
    get.mockImplementation(async () => {
      refresh.confirmDrafts(); // 非登记类确认（无台账/无快照）
      return dayAt('KNOWN-STALE');
    });
    const v = await store.day('2033-01-01');
    expect(v).toBeNull(); // 渲染链不得收到已判旧快照
    expect(v?.slots?.['9']).not.toBe('KNOWN-STALE');
    expect(store.peek('day:2033-01-01')).toBeUndefined(); // 缓存零污染
    expect(get).toHaveBeenCalledTimes(3); // 1 + 2 重取封顶，有界
  });

  it('R17 有界：连续封顶 3 轮后末位兜底 resolve 本次响应（避免永久无数据/白屏），提交清零轮次', async () => {
    vi.useFakeTimers();
    try {
      const { store, refresh } = await fresh();
      get.mockImplementation(async () => {
        refresh.confirmDrafts(); // 每次落地前都推进确认代号 → 永远判旧
        return dayAt('KNOWN-STALE');
      });
      expect(await store.day('2033-01-02')).toBeNull(); // 第 1 轮封顶
      await vi.advanceTimersByTimeAsync(400); // 快频重验 → 第 2 轮封顶（void 链）
      await vi.advanceTimersByTimeAsync(400); // → 第 3 轮 → 末位兜底接受显示，不再排重验
      expect(get.mock.calls.length).toBeLessThanOrEqual(12); // 3 轮 × 3 读，有界防环
      // 确认风暴平息后：正常读取提交、轮次已清零
      store.invalidate(['day:2033-01-02']);
      get.mockImplementation(async () => dayAt('settled'));
      const v = await store.day('2033-01-02');
      expect(v.slots['9']).toBe('settled');
    } finally {
      vi.useRealTimers();
    }
  });

  it('R15：patchLocal 确认路径刷新登记值（快照与缓存对象退休解耦，不攥旧引用）', async () => {
    const { store, refresh } = await fresh();
    get.mockResolvedValueOnce(dayAt('v1'));
    await store.day('2026-11-13'); // 提交 v1 → 登记 v1
    store.patchLocal<Day>('day:2026-11-13', (d) => {
      d.slots['9'] = 'v2-confirmed';
    }); // 乐观确认 v2 → 登记快照 v2（深拷贝，独立于缓存对象）
    store.invalidate(['day:2026-11-13']); // 缓存对象退休
    get.mockImplementation(async () => {
      refresh.noteInput('slot:2026-11-13:9', 'x');
      refresh.confirmDrafts();
      return dayAt('late-stale');
    });
    const v = await store.day('2026-11-13'); // 三次判旧 → 终态
    expect(v.slots['9']).toBe('v2-confirmed'); // 解析登记值（最近确认写入）
  });

  it('confirmGen 与编辑修订解耦：每次 flush 确认回执恰 +1；无确认写入时读取同值不误伤', async () => {
    const { store, refresh } = await fresh();
    expect(refresh.currentConfirmGen()).toBe(0);
    refresh.noteInput('slot:2026-11-09:9', 'a'); // 仅编辑不确认 → 代号不动
    expect(refresh.currentConfirmGen()).toBe(0);
    refresh.confirmDrafts();
    expect(refresh.currentConfirmGen()).toBe(1);
    refresh.confirmDrafts();
    expect(refresh.currentConfirmGen()).toBe(2);
    // R14 关键判定：编辑 rev=2 后发起的读取，确认回执（confirmGen 2→3）后落地 →
    // 严格 > 成立（旧实现 rev 同值漏判）
    get.mockResolvedValueOnce(dayAt('r14'));
    const p = store.day('2026-11-12'); // readGen=2
    refresh.noteInput('slot:2026-11-12:9', 'z');
    refresh.confirmDrafts(); // confirmGen=3
    get.mockResolvedValueOnce(dayAt('r14-fresh'));
    const v = await p;
    expect(v.slots['9']).toBe('r14-fresh'); // 作废重取，旧实现此处会接受 r14
  });

  it('防 R10 回归：确认回执清除 draft（非永久保留实现）', async () => {
    const { refresh } = await fresh();
    refresh.noteInput('slot:2026-11-09:9', 'x');
    expect(refresh.hasDraft('slot:2026-11-09:9')).toBe(true);
    refresh.confirmDrafts();
    expect(refresh.hasDraft('slot:2026-11-09:9')).toBe(false);
  });
});
