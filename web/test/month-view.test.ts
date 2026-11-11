// @vitest-environment happy-dom
/**
 * [MonthUx 需求①⑤] 月视图渲染：
 * ① TO DO 虚改实——直接渲染服务端真实行（无 ghost 占位、每行带删除按钮）；
 * ⑤ 习惯卡片——按真实行动态渲染（idx 用行内值，支持空洞）、卡带删除入口、
 *   末尾「+ 添加习惯」按钮（满 4 张隐藏）；wire 点击 → enqueue habit.add / habit.delete。
 * mock store 模式抄 i18n-render.test.ts / wire.test.ts。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Habit, MonthView } from '@serai-agenda/shared/views';

const enqueued: { op: unknown; opts?: Record<string, unknown> }[] = [];
let monthView: MonthView;

vi.mock('../src/sync.js', () => ({
  enqueue: (op: unknown, opts?: Record<string, unknown>) => {
    enqueued.push({ op, ...(opts !== undefined ? { opts } : {}) });
  },
  flush: vi.fn(async () => {}),
  init: vi.fn(),
}));
vi.mock('../src/store.js', () => ({
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
  month: async () => monthView,
  peek: () => undefined,
  patchLocal: vi.fn(),
  invalidate: vi.fn(),
  projects: vi.fn(async () => []),
  loadScope: vi.fn(async () => undefined),
  marks: vi.fn(async () => new Set<string>()),
  subscribeRerender: vi.fn(),
}));
vi.mock('../src/router.js', () => ({
  go: vi.fn(),
  currentRoute: () => ({ view: 'month', date: '2026-11' }),
}));

import { setLang, t } from '../src/i18n/index.js';
import { wire, setRerender, applyLocal, toOp } from '../src/binding.js';
import * as store from '../src/store.js';
import { render as renderDesktop, renderMobile } from '../src/views/month.js';

const ID1 = '3f2504e0-4f89-41d3-9a0c-42495f2b8a77';
const ID2 = '11111111-1111-4111-8111-111111111111';
const ID3 = '22222222-2222-4222-8222-222222222222';

function mkMonth(habits: Habit[]): MonthView {
  return {
    month: '2026-11',
    rate: 0,
    money: { income: '', expense: '', balance: '', saving: '' },
    todos: [
      { id: ID1, month: '2026-11', text: '交报告', done: false, position: 1 },
      { id: ID2, month: '2026-11', text: '', done: false, position: 2 },
      { id: ID3, month: '2026-11', text: '', done: true, position: 3 },
    ],
    habits,
    days: [],
  };
}

beforeEach(() => {
  enqueued.length = 0;
  setLang('zh');
  monthView = mkMonth([{ month: '2026-11', idx: 0, name: '健身', checked: [1, 2] }]);
});

describe('① TO DO 真实行渲染', () => {
  it('桌面：行数 = 真实行数（无 ghost 补位），每行带 del-item 按钮', async () => {
    const html = await renderDesktop({ view: 'month', date: '2026-11' });
    expect(html.split('data-act="del-item" data-tpl="todo"').length - 1).toBe(3);
    expect(html).not.toMatch(/data-ghost="1"[^>]*data-bind="todo:/);
    expect(html).toContain(`data-bind="todo:${ID1}:text"`);
  });

  it('手机：同样只渲染真实行', async () => {
    const html = await renderMobile({ view: 'month', date: '2026-11' });
    expect(html.split('data-act="del-item" data-tpl="todo"').length - 1).toBe(3);
  });
});

describe('⑤ 习惯卡片渲染', () => {
  it('1 张真实卡 → 1 张卡 + 添加按钮；data-bind 用行内 idx', async () => {
    const html = await renderDesktop({ view: 'month', date: '2026-11' });
    expect(html.split('class="habit-name"').length - 1).toBe(1);
    expect(html).toContain('data-bind="habit:2026-11:0:name"');
    expect(html).toContain('data-act="habit-add"');
    expect(html).toContain(t('month.habitAdd'));
    expect(html).toContain('data-act="habit-remove" data-bind="habit-del:2026-11:0"');
  });

  it('空洞 idx（0 与 2）按真实值渲染两张；手机同款', async () => {
    monthView = mkMonth([
      { month: '2026-11', idx: 0, name: 'A', checked: [] },
      { month: '2026-11', idx: 2, name: 'C', checked: [] },
    ]);
    const html = await renderDesktop({ view: 'month', date: '2026-11' });
    expect(html).toContain('data-bind="habit:2026-11:2:name"');
    expect(html).toContain('data-bind="habit-check:2026-11:2:1"');
    expect(html).not.toContain('data-bind="habit:2026-11:1:name"');
    const m = await renderMobile({ view: 'month', date: '2026-11' });
    expect(m).toContain('data-bind="habit:2026-11:2:name"');
  });

  it('满 4 张：隐藏「+ 添加习惯」', async () => {
    monthView = mkMonth(
      [0, 1, 2, 3].map((idx) => ({
        month: '2026-11',
        idx,
        name: `H${idx}`,
        checked: [],
      })),
    );
    const html = await renderDesktop({ view: 'month', date: '2026-11' });
    expect(html).not.toContain('data-act="habit-add"');
    expect(html.split('data-act="habit-remove"').length - 1).toBe(4);
  });
});

describe('⑤ wire：habit-add / habit-remove 点击 → enqueue', () => {
  function mount(html: string): HTMLElement {
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const root = document.getElementById('root')!;
    setRerender(() => {});
    wire(root);
    return root;
  }

  it('点「+ 添加习惯」→ habit.add（month 级 Op，scope=month:2026-11）', () => {
    const root = mount(
      `<button data-act="habit-add" data-bind="habit-add:2026-11" data-scope="month:2026-11">+</button>`,
    );
    root.querySelector<HTMLElement>('[data-act="habit-add"]')!.click();
    expect(enqueued[0]?.op).toEqual({ op: 'habit.add', month: '2026-11' });
  });

  it('点卡片 ✕ → habit.delete（按行内 idx）', () => {
    const root = mount(
      `<button data-act="habit-remove" data-bind="habit-del:2026-11:2" data-scope="month:2026-11">✕</button>`,
    );
    root.querySelector<HTMLElement>('[data-act="habit-remove"]')!.click();
    expect(enqueued[0]?.op).toEqual({ op: 'habit.delete', month: '2026-11', idx: 2 });
  });
});

describe('⑤ toOp 槽位放宽 + 新 kind', () => {
  it('habit/habit-check 接受 idx 3，拒绝 idx 4；habit-add/habit-del 形状', async () => {
    const { toOp } = await import('../src/binding.js');
    expect(toOp('habit:2026-11:3:name', '早睡')?.op).toEqual({
      op: 'habit.patch',
      month: '2026-11',
      idx: 3,
      name: '早睡',
    });
    expect(toOp('habit-check:2026-11:3:9', true)?.op).toEqual({
      op: 'habit.check',
      month: '2026-11',
      idx: 3,
      day: 9,
      checked: true,
    });
    expect(toOp('habit:2026-11:4:name', 'x')).toBeNull();
    expect(toOp('habit-check:2026-11:-1:9', true)).toBeNull();
    expect(toOp('habit-add:2026-11', true)?.op).toEqual({
      op: 'habit.add',
      month: '2026-11',
    });
    expect(toOp('habit-del:2026-11:1', true)?.op).toEqual({
      op: 'habit.delete',
      month: '2026-11',
      idx: 1,
    });
  });
});

describe('[D-2] habit.add 乐观槽位=最小空闲槽（与服务端 planHabitAdd 对齐）', () => {
  // 让 mock 的 patchLocal 真正把 mutator 作用到 monthView 上，验证乐观态
  beforeEach(() => {
    vi.mocked(store.patchLocal).mockImplementation((_scope: string, fn: unknown) => {
      (fn as (m: MonthView) => void)(monthView);
    });
  });

  const add = () =>
    applyLocal({ op: { op: 'habit.add', month: '2026-11' }, scope: 'month:2026-11' });

  it('有空洞 [0,2,3] 时新增落 idx1 且按 idx 升序', () => {
    monthView = mkMonth([0, 2, 3].map((idx) => ({ month: '2026-11', idx, name: 'h' + idx, checked: [] })));
    add();
    expect(monthView.habits.map((h) => h.idx)).toEqual([0, 1, 2, 3]);
    expect(monthView.habits[1]).toMatchObject({ idx: 1, name: '', checked: [] });
  });

  it('无空洞 [0,1] 时新增落 idx2（行为不变）', () => {
    monthView = mkMonth([0, 1].map((idx) => ({ month: '2026-11', idx, name: 'h' + idx, checked: [] })));
    add();
    expect(monthView.habits.map((h) => h.idx)).toEqual([0, 1, 2]);
  });

  it('满 4 张乐观不补（服务端 400 由权威重载兜底）', () => {
    monthView = mkMonth([0, 1, 2, 3].map((idx) => ({ month: '2026-11', idx, name: 'h' + idx, checked: [] })));
    add();
    expect(monthView.habits.length).toBe(4);
  });

  it('空洞新增的 idx1 新卡可命名（toOp 生成合法 Op，不再被 isHabitIdx 拒绝）', () => {
    monthView = mkMonth([0, 2, 3].map((idx) => ({ month: '2026-11', idx, name: 'h' + idx, checked: [] })));
    add();
    const card = monthView.habits.find((h) => h.idx === 1);
    expect(card).toBeTruthy();
    const r = toOp('habit:2026-11:1:name', '晨跑');
    expect(r?.op).toEqual({ op: 'habit.patch', month: '2026-11', idx: 1, name: '晨跑' });
  });
});
