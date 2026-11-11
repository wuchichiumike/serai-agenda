/**
 * [MonthUx-fixR456] R4/R5 集成回归（t4 评审复现场景，happy-dom + 真实
 * main/store/sync/refresh/binding/views 模块，仅 mock fetch 与 EventSource）：
 * - R4a 干净聚焦字段 + 远端同字段更新：invalidate → 重渲染显示服务端新值，
 *   焦点保留（restoreFocus 不再回放旧值遮住远端）。
 * - R4b 慢 GET：invalidate 后第 2 次 GET 延迟落地期间用户键入 → 旧快照
 *   不得盖掉未落库输入（draft 层）；骨架不得替换正在编辑的 DOM；
 *   编辑按 400ms 防抖正常落库。
 * - R5 年历跳月 #/month/YYYY-MM-DD：normalize 唯一入口归一 YYYY-MM（旧 hash
 *   兼容），scope month:YYYY-MM 的 invalidate 触发重取重渲染，与直接
 *   #/month/2026-11 行为一致。
 */

// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* —— 数据夹具（可变，模拟服务端演进） —— */

let slot9 = 'old';
let todoText = 'A';

const me = {
  user: { id: 'u1', name: 'me', role: 'owner' },
  session: { kind: 'cookie', expiresAt: 0 },
  tz: 'Asia/Shanghai',
  today: '2026-11-09',
};

const dayView = () => ({
  date: '2026-11-09',
  grid: '',
  summary: '',
  mood: null,
  weather: null,
  slots: { '9': slot9 },
});

const monthView = () => ({
  month: '2026-11',
  rate: 0,
  money: { income: '', expense: '', balance: '', saving: '' },
  todos: [{ id: 't1', month: '2026-11', text: todoText, done: false, position: 1024 }],
  habits: [{ month: '2026-11', idx: 0, name: '跑步', checked: [] }],
  days: [],
});

const opsRes = (n: number) => ({
  changeId: `op-${n}`,
  noop: false,
  scopes: [],
  summary: '',
  created: {},
  preview: [],
});

/* —— fetch / EventSource stub —— */

let calls: string[] = [];
let opsBodies: string[] = [];
let opsN = 0;
let daysGets = 0;
let monthsGets = 0;
let slowResolve: ((v: unknown) => void) | null = null;
/** 开启后 days GET（首屏之后）返回未决 Promise，由测试手动放行（模拟慢 GET 旧快照迟到） */
let slowMode = false;
/** 开启后 api/ops POST 挂起，由 resolveOps(i) 逐个放行（模拟落库在途窗口） */
let slowOps = false;
let postOps = 0;
let opsResolvers: Array<() => void> = [];
/** [MonthUx-fixR13] 开启后 days GET（首屏之后）以「请求发起时刻」冻结快照并挂起，
    由 frozenResolvers 逐个放行（模拟在途旧 GET 晚于 POST 确认迟到落地） */
let frozenMode = false;
let frozenResolvers: Array<() => void> = [];

class MockES {
  static instances: MockES[] = [];
  listeners: Record<string, (ev: { data: string }) => void> = {};
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_url: string) {
    MockES.instances.push(this);
  }
  addEventListener(type: string, cb: (ev: { data: string }) => void): void {
    this.listeners[type] = cb;
  }
  close(): void {}
  emitChange(scopes: string[]): void {
    const data = { changeId: `r-${MockES.instances.length}-${scopes.join('/')}`, scopes };
    this.listeners.change?.({ data: JSON.stringify(data) });
  }
}

function ok(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  } as unknown as Response;
}

vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
  const u = String(url);
  calls.push(u);
  if (/api\/auth\/me/.test(u)) return ok(me);
  if (/api\/days\?/.test(u)) return ok([]);
  if (/api\/days\//.test(u)) {
    daysGets += 1;
    if (frozenMode && daysGets > 1) {
      const snap = dayView(); // 请求发起即冻结快照
      return new Promise((r) => {
        frozenResolvers.push(() => r(ok(snap)));
      });
    }
    if (slowMode && daysGets > 1) {
      // 未决 Promise，响应体在 resolve 时刻取 slot9（键入只改 DOM 不改夹具 → 旧快照）
      return new Promise((r) => {
        slowResolve = () => r(ok(dayView()));
      });
    }
    return ok(dayView());
  }
  if (/api\/months\//.test(u)) {
    monthsGets += 1;
    return ok(monthView());
  }
  if (/api\/ops/.test(u)) {
    opsBodies.push(String(init?.body ?? ''));
    const n = ++opsN;
    postOps += 1;
    if (slowOps) {
      return new Promise((r) => {
        opsResolvers.push(() => r(ok(opsRes(n))));
      });
    }
    return ok(opsRes(n));
  }
  if (/api\/agent\/status/.test(u)) return ok({ mode: 'rules', name: '规则' });
  if (/api\/agent\/conversations/.test(u)) return ok({ id: 'conv1', messages: [] });
  return ok({});
}));
vi.stubGlobal('EventSource', MockES);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function boot(hash: string): Promise<void> {
  document.body.innerHTML = '<div id="root"></div>';
  calls = [];
  opsBodies = [];
  opsN = 0;
  postOps = 0;
  opsResolvers = [];
  frozenResolvers = [];
  daysGets = 0;
  monthsGets = 0;
  slowResolve = null;
  MockES.instances = [];
  window.location.hash = hash;
  vi.resetModules();
  await import('../src/main.js');
  await vi.waitFor(
    () => {
      const v = document.getElementById('view');
      expect(v).toBeTruthy();
      expect(v!.innerHTML).toContain('sheet');
    },
    { timeout: 2000, polling: 10 },
  );
}

const resolveOps = (i: number): void => opsResolvers[i]!();

function emitChange(scopes: string[]): void {
  expect(MockES.instances.length).toBeGreaterThan(0);
  MockES.instances[MockES.instances.length - 1]!.emitChange(scopes);
}

const slotEl = (): HTMLInputElement =>
  document.querySelector<HTMLInputElement>('[data-bind="slot:2026-11-09:9"]')!;
const todoEl = (): HTMLInputElement =>
  document.querySelector<HTMLInputElement>('[data-bind="todo:t1:text"]')!;

beforeEach(() => {
  slot9 = 'old';
  todoText = 'A';
  slowMode = false;
  slowOps = false;
  frozenMode = false;
});

describe('main 集成（真实模块 + mock fetch/EventSource）', () => {
  it('R4a：干净聚焦 + 远端同字段更新 → 重渲染显示远端新值，焦点保留', async () => {
    await boot('#/day/2026-11-09');
    const el = slotEl();
    expect(el.value).toBe('old');
    el.focus();
    el.setSelectionRange(3, 3);

    slot9 = 'remote'; // 远端把同字段改了
    emitChange(['day:2026-11-09']);

    await vi.waitFor(
      () => {
        const e2 = slotEl();
        expect(e2.value).toBe('remote'); // 不被旧值回放遮住
        expect(document.activeElement).toBe(e2); // 焦点保留
        expect(e2.selectionStart).toBe(6); // 光标末尾
      },
      { timeout: 1500, polling: 10 },
    );
    expect(daysGets).toBeGreaterThanOrEqual(2); // 失效后自动重取
  });

  it('R4b：慢 GET 期间键入 → 旧快照落地不盖输入；骨架不替换编辑中 DOM；编辑落库', async () => {
    slowMode = true;
    await boot('#/day/2026-11-09');
    const el = slotEl();
    el.focus();
    el.setSelectionRange(3, 3);

    emitChange(['day:2026-11-09']); // 第 2 次 GET 在途（延迟落地）
    await sleep(40);
    expect(slotEl()).toBe(el); // 编辑中的 DOM 原样在场
    el.value = 'oldX';
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));

    await sleep(170); // 越过骨架阈值（150ms）
    expect(document.querySelector('#view .skeleton')).toBeNull(); // 后台更新不出骨架

    slowResolve!(); // 旧快照（服务端 'old'）迟到落地
    await vi.waitFor(
      () => {
        const e2 = slotEl();
        expect(e2.value).toBe('oldX'); // 不回落旧快照
        expect(document.activeElement).toBe(e2);
        expect(e2.selectionStart).toBe(4);
      },
      { timeout: 1500, polling: 10 },
    );
    await vi.waitFor(
      () => {
        expect(opsBodies.some((b) => b.includes('oldX'))).toBe(true); // 400ms 防抖落库
      },
      { timeout: 1500, polling: 20 },
    );
  });

  it('R5：跳月 #/month/2026-11-01 归一为 YYYY-MM，month:2026-11 失效自动重取重渲染（与直链一致）', async () => {
    // 年历 goto-month 传整日期：旧 hash 兼容 + 唯一入口归一
    await boot('#/month/2026-11-01');
    expect(window.location.hash).toBe('#/month/2026-11');
    expect(calls.some((c) => /api\/months\/2026-11$/.test(c))).toBe(true);
    expect(todoEl().value).toBe('A');

    const n = monthsGets;
    todoText = 'B'; // 远端改动
    emitChange(['month:2026-11']);
    await vi.waitFor(
      () => {
        expect(monthsGets).toBeGreaterThan(n); // scope 匹配 → 重取
        expect(todoEl().value).toBe('B'); // 自动重渲染
      },
      { timeout: 1500, polling: 10 },
    );

    // 直接 #/month/2026-11：行为一致
    todoText = 'A';
    await boot('#/month/2026-11');
    const m = monthsGets;
    todoText = 'C';
    emitChange(['month:2026-11']);
    await vi.waitFor(
      () => {
        expect(monthsGets).toBeGreaterThan(m);
        expect(todoEl().value).toBe('C');
      },
      { timeout: 1500, polling: 10 },
    );
  });

  it('R10：普通输入落库成功后，远端同字段更新不被陈旧 draft 遮蔽', async () => {
    await boot('#/day/2026-11-09');
    const el = slotEl();
    el.focus();
    el.value = 'saved-local';
    el.dispatchEvent(new InputEvent('input', { bubbles: true })); // noteInput + enqueue(400ms)
    await vi.waitFor(
      () => expect(opsBodies.some((b) => b.includes('saved-local'))).toBe(true), // POST 成功回执
      { timeout: 1500, polling: 10 },
    );
    const g = daysGets;
    await sleep(50);
    expect(daysGets).toBe(g); // 正常保存路径无多余重绘（回执只清 draft，不渲染）

    slot9 = 'remote-later'; // 远端写同字段（本设备无重渲染——缺陷的滋生窗口）
    emitChange(['day:2026-11-09']);
    await vi.waitFor(
      () => {
        const e2 = slotEl();
        expect(e2.value).toBe('remote-later'); // 缺陷行为：value 停留 saved-local
        expect(e2.getAttribute('value')).toBe('remote-later'); // 渲染值（defaultValue）也是新值
        expect(document.activeElement).toBe(e2);
      },
      { timeout: 1500, polling: 10 },
    );
  });

  it('R10b：落库在途（确认窗口）连续键入 → 最新 draft 不被旧确认吞掉', async () => {
    slowOps = true;
    await boot('#/day/2026-11-09');
    const el = slotEl();
    el.focus();
    el.value = 'saved-local';
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await vi.waitFor(() => expect(postOps).toBe(1)); // 第 1 笔 POST 在途（队列已排空）
    el.value = 'final';
    el.dispatchEvent(new InputEvent('input', { bubbles: true })); // 窗口内新修订入队

    slot9 = 'saved-local'; // 第 1 笔被服务端接受
    resolveOps(0); // 成功回执：队列非空 → 状态 saving，不发确认 → draft 保留
    await sleep(20);
    emitChange(['day:2026-11-09']); // 确认窗口内的远端失效 → 重渲染
    await vi.waitFor(
      () => {
        expect(slotEl().value).toBe('final'); // 不被服务端旧值 saved-local 盖回
      },
      { timeout: 1500, polling: 10 },
    );

    await vi.waitFor(() => expect(postOps).toBe(2)); // 第 2 笔（final）发出
    resolveOps(1); // final 确认落库 → saved 回执 → 清 draft
    await sleep(20);
    slot9 = 'remote-later';
    emitChange(['day:2026-11-09']);
    await vi.waitFor(
      () => {
        expect(slotEl().value).toBe('remote-later'); // 确认之后远端更新正常生效
      },
      { timeout: 1500, polling: 10 },
    );
  });

  it('R13：在途旧 GET 晚于 POST 确认迟到落地 → 作废重取，UI 与缓存均为已确认新值', async () => {
    frozenMode = true; // 慢 GET：请求发起即冻结快照（reviewer 场景关键时序）
    await boot('#/day/2026-11-09');
    const el = slotEl();
    expect(el.value).toBe('old');
    el.focus();

    emitChange(['day:2026-11-09']); // GET#2 起点（快照冻结为 old，挂起）
    await vi.waitFor(() => expect(frozenResolvers.length).toBe(1));
    await sleep(30);
    el.value = 'typed-after-get-start';
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await vi.waitFor(
      () => expect(opsBodies.some((b) => b.includes('typed-after-get-start'))).toBe(true), // 500ms 防抖 POST 确认
      { timeout: 1500, polling: 10 },
    );
    slot9 = 'typed-after-get-start'; // 服务端权威值 = 已确认新值

    frozenResolvers.shift()!(); // 释放迟到 GET（old 快照）→ 水印判定过期 → 有界重取
    await vi.waitFor(() => expect(frozenResolvers.length).toBe(1)); // 重取 GET#3 已发起
    frozenResolvers.shift()!(); // 放行（其快照冻结于重取起点 = 新值）

    await vi.waitFor(
      () => {
        const e2 = slotEl();
        expect(e2.value).toBe('typed-after-get-start'); // UI 不得回 old
        expect(e2.getAttribute('value')).toBe('typed-after-get-start'); // defaultValue 同为最新
      },
      { timeout: 1500, polling: 10 },
    );
    const store = await import('../src/store.js');
    expect(store.peek<{ slots: Record<string, string> }>('day:2026-11-09')!.slots['9']).toBe(
      'typed-after-get-start',
    ); // 缓存未被旧快照污染
    expect(daysGets).toBeLessThanOrEqual(4); // 有界：首屏 + 迟到 + 重取（+ 余量）
  });

  it('R14：先键入后发慢 GET（反向竞态）→ POST 确认后迟到旧 GET 作废重取，UI 与缓存均为新值', async () => {
    frozenMode = true; // GET 请求发起即冻结快照
    await boot('#/day/2026-11-09');
    const el = slotEl();
    expect(el.value).toBe('old');
    el.focus();
    el.value = 'typed-before-get-start';
    el.dispatchEvent(new InputEvent('input', { bubbles: true })); // 编辑 rev=1（POST 400ms 防抖）
    el.blur(); // 无焦点：SSE 分支不 flush（reviewer 复现时序）

    emitChange(['day:2026-11-09']); // GET#2 起点：confirmGen=0，快照冻结为 old，挂起
    await vi.waitFor(() => expect(frozenResolvers.length).toBe(1));

    slot9 = 'typed-before-get-start'; // POST 落库后服务端权威值
    await vi.waitFor(
      () => expect(opsBodies.some((b) => b.includes('typed-before-get-start'))).toBe(true), // 500ms 防抖 POST 成功 → saved 回执（confirmGen+1、draft 清）
      { timeout: 1500, polling: 10 },
    );

    frozenResolvers.shift()!(); // 释放迟到 GET（old 快照）→ 代号严格大于读取戳 → 作废重取
    await vi.waitFor(() => expect(frozenResolvers.length).toBe(1)); // 重取 GET#3 已发起
    frozenResolvers.shift()!(); // 放行（其快照冻结于重取起点 = 新值）

    await vi.waitFor(
      () => {
        const e2 = slotEl();
        expect(e2.value).toBe('typed-before-get-start'); // 缺陷行为：回 old
        expect(e2.getAttribute('value')).toBe('typed-before-get-start'); // defaultValue 同为最新
      },
      { timeout: 1500, polling: 10 },
    );
    const store = await import('../src/store.js');
    expect(store.peek<{ slots: Record<string, string> }>('day:2026-11-09')!.slots['9']).toBe(
      'typed-before-get-start',
    ); // 缓存零污染（缺陷实测 gets=2 未重取、cache=old）
    expect(daysGets).toBeLessThanOrEqual(4); // 有界
  });
});
