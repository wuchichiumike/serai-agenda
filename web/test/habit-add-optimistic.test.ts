// @vitest-environment happy-dom
/**
 * [MonthUx-fixR2fe] binding.applyLocal 'habit.add' 乐观 idx 对齐服务端
 * planHabitAdd append（0..3 最小空闲槽，t7 报备遗留）：
 * - 空洞场景（满四删 idx1 再增）：乐观新卡落 idx1（不再 max+1=4 被 toOp 0..3
 *   校验静默拦截）、按 idx 升序插入（= 服务端读取层 ORDER BY idx ASC）；
 * - 乐观后可命名可打卡（toOp 正常生成 Op）；
 * - 权威重载路径：服务端结果与乐观缓存深度一致（无跳变）；
 * - 无空洞满四：乐观不补卡（服务端 400 → toast + 回滚重载）；
 * - 无空洞未满四：max+1 行为不变；
 * - web 路径不携带 after（插位仅他端产生 → SSE invalidate 权威重载）；
 * - wire 端到端：点「+ 添加习惯」→ enqueue + 乐观补卡 + 新卡输入正常发出 Op。
 * 真实 store/binding/views.month 模块；mock api（夹具）与 sync（记录 enqueue）。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Habit, MonthView } from '@serai-agenda/shared/views';
import type * as StoreNS from '../src/store.js';
import type * as BindingNS from '../src/binding.js';

type StoreMod = typeof StoreNS;
type BindingMod = typeof BindingNS;

let fixture: MonthView;
const enq: { op: unknown; opts?: unknown }[] = [];

vi.mock('../src/api.js', () => ({
  get: vi.fn(async () => structuredClone(fixture)),
  post: vi.fn(async () => ({ changeId: 'c1', noop: false, scopes: [], summary: '', created: {}, preview: [] })),
  del: vi.fn(async () => {}),
  postStream: vi.fn(async () => null),
  UNAUTHORIZED_EVENT: 'agenda:unauthorized',
  ApiError: class ApiError extends Error {
    code = 'Network';
    status = 0;
    details = {};
  },
}));
vi.mock('../src/sync.js', () => ({
  enqueue: (op: unknown, opts?: unknown) => void enq.push({ op, opts }),
  flush: vi.fn(async () => {}),
  ownChanges: new Set<string>(),
  onStatus: vi.fn(() => () => {}),
}));

const H = (idx: number, name = ''): Habit => ({ month: '2026-11', idx, name, checked: [] });

const mkMonth = (habits: Habit[]): MonthView => ({
  month: '2026-11',
  rate: 0,
  money: { income: '', expense: '', balance: '', saving: '' },
  todos: [],
  habits,
  days: [],
});

async function fresh(habits: Habit[]): Promise<{ store: StoreMod; binding: BindingMod }> {
  vi.resetModules();
  enq.length = 0;
  fixture = mkMonth(habits);
  const store = await import('../src/store.js');
  store.setMe({
    user: { id: 'u1', name: 'me', role: 'owner' },
    session: { kind: 'cookie', expiresAt: 0 },
    tz: 'Asia/Shanghai',
    today: '2026-11-09',
  } as never);
  await store.month('2026-11'); // 种子缓存（真实 store.load → mock api）
  const binding = await import('../src/binding.js');
  return { store, binding };
}

describe('applyLocal habit.add 乐观落位（R2fe）', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="toast"></div>';
  });

  it('空洞场景（满四删 idx1 → {0,2,3}）：新卡落最小空闲槽 idx1，升序插入', async () => {
    const { store, binding } = await fresh([H(0, 'a'), H(2, 'c'), H(3, 'd')]);
    const r = binding.toOp('habit-add:2026-11', true, { scope: 'month:2026-11' });
    expect(r).not.toBeNull();
    binding.applyLocal(r!);
    const hs = store.peek<MonthView>('month:2026-11')!.habits;
    expect(hs.map((h) => h.idx)).toEqual([0, 1, 2, 3]); // 不是 max+1=4
    expect(hs[1]).toEqual({ month: '2026-11', idx: 1, name: '', checked: [] });
  });

  it('乐观补卡后可命名可打卡（toOp 0..3 校验通过、Op 正常生成）', async () => {
    const { store, binding } = await fresh([H(0, 'a'), H(2, 'c'), H(3, 'd')]);
    binding.applyLocal(binding.toOp('habit-add:2026-11', true, { scope: 'month:2026-11' })!);
    const name = binding.toOp('habit:2026-11:1:name', '早起', { scope: 'month:2026-11' });
    expect(name?.op).toEqual({ op: 'habit.patch', month: '2026-11', idx: 1, name: '早起' });
    const check = binding.toOp('habit-check:2026-11:1:12', true, { scope: 'month:2026-11' });
    expect(check?.op).toEqual({ op: 'habit.check', month: '2026-11', idx: 1, day: 12, checked: true });
    // 乐观应用编辑后缓存一致（新卡可写）
    binding.applyLocal(name!);
    expect(store.peek<MonthView>('month:2026-11')!.habits[1]!.name).toBe('早起');
  });

  it('权威重载路径：服务端 append 结果（最小空闲槽）与乐观缓存深度一致', async () => {
    const { store, binding } = await fresh([H(0, 'a'), H(2, 'c'), H(3, 'd')]);
    binding.applyLocal(binding.toOp('habit-add:2026-11', true, { scope: 'month:2026-11' })!);
    const optimistic = structuredClone(store.peek<MonthView>('month:2026-11')!.habits);
    // 服务端落库后的权威视图（planHabitAdd append：idx1 空卡，读取层 ORDER BY idx ASC）
    fixture = mkMonth([H(0, 'a'), H(1, ''), H(2, 'c'), H(3, 'd')]);
    store.invalidate(['month:2026-11']);
    const reloaded = await store.month('2026-11');
    expect(reloaded.habits).toEqual(optimistic); // 重载无跳变
  });

  it('无空洞满四（{0,1,2,3}）：乐观不补第 5 张（服务端 400 → toast+回滚重载）', async () => {
    const { store, binding } = await fresh([H(0), H(1), H(2), H(3)]);
    binding.applyLocal(binding.toOp('habit-add:2026-11', true, { scope: 'month:2026-11' })!);
    const hs = store.peek<MonthView>('month:2026-11')!.habits;
    expect(hs.map((h) => h.idx)).toEqual([0, 1, 2, 3]); // 不造 idx4 幽灵卡
  });

  it('无空洞未满四（{0,1}）：落 idx2，max+1 行为不变', async () => {
    const { store, binding } = await fresh([H(0), H(1)]);
    binding.applyLocal(binding.toOp('habit-add:2026-11', true, { scope: 'month:2026-11' })!);
    expect(store.peek<MonthView>('month:2026-11')!.habits.map((h) => h.idx)).toEqual([0, 1, 2]);
  });

  it('after 插位路径核对：web 按钮 Op 不携带 after（append 语义）；after 仅他端产生走权威重载', async () => {
    const { binding } = await fresh([H(0)]);
    const r = binding.toOp('habit-add:2026-11', true, { scope: 'month:2026-11' })!;
    expect('after' in (r.op as object)).toBe(false); // 乐观层只需对齐 append 分支
    expect(r.op).toEqual({ op: 'habit.add', month: '2026-11' });
  });

  it('wire 端到端：空洞月点「+ 添加习惯」→ enqueue + 乐观补卡 + 新卡输入 Op 正常发出', async () => {
    const { store, binding } = await fresh([H(0, 'a'), H(2, 'c'), H(3, 'd')]);
    const { render } = await import('../src/views/month.js');
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.innerHTML = await render({ view: 'month', date: '2026-11' });
    binding.wire(host);
    binding.setRerender(() => {
      void render({ view: 'month', date: '2026-11' }).then((h) => {
        host.innerHTML = h;
      });
    });

    host.querySelector<HTMLElement>('.habit-add')!.click();
    expect(enq[0]!.op).toEqual({ op: 'habit.add', month: '2026-11' });
    expect(store.peek<MonthView>('month:2026-11')!.habits.map((h) => h.idx)).toEqual([0, 1, 2, 3]);

    // 乐观补卡即时重渲染：新卡名称框在场（旧 max+1 缺陷下它永远发不出 Op）
    await vi.waitFor(
      () => {
        expect(host.querySelector('[data-bind="habit:2026-11:1:name"]')).toBeTruthy();
      },
      { timeout: 1000, polling: 10 },
    );
    const inp = host.querySelector<HTMLInputElement>('[data-bind="habit:2026-11:1:name"]')!;
    inp.value = '早起';
    inp.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await vi.waitFor(
      () => {
        expect(enq.some((e) => JSON.stringify(e.op).includes('"habit.patch"') && JSON.stringify(e.op).includes('"idx":1'))).toBe(true);
      },
      { timeout: 1000, polling: 10 },
    );
  });
});
