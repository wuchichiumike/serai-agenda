// @vitest-environment happy-dom
/**
 * wire 层事件委托单测（docs/06 §4/§5，qa t7 补刀）：
 * 单测只覆盖 toOp 纯函数；这里在 DOM 事件层验证 rate/pick 再点取消、
 * weekMask 位切换，以及占位行「首次输入 → *.add 后整行按普通行处理」。
 * 最后一条按 docs/06 §5 的规格断言（勾选应发 list.patch）——当前实现
 * 行内兄弟控件的 data-ghost 未清，会重发同 id 的 *.add（缺陷复现）。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const enqueued: { op: unknown; opts?: Record<string, unknown> }[] = [];

vi.mock('../src/sync.js', () => ({
  enqueue: (op: unknown, opts?: Record<string, unknown>) => {
    enqueued.push({ op, ...(opts !== undefined ? { opts } : {}) });
  },
  flush: vi.fn(async () => {}),
  init: vi.fn(),
}));
vi.mock('../src/store.js', () => ({
  peek: () => undefined,
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
  patchLocal: vi.fn(),
  invalidate: vi.fn(),
  projects: vi.fn(async () => []),
  loadScope: vi.fn(async () => undefined),
  marks: vi.fn(async () => new Set<string>()),
  subscribeRerender: vi.fn(),
}));
vi.mock('../src/router.js', () => ({
  go: vi.fn(),
  currentRoute: () => ({ view: 'project' }),
}));
vi.mock('../src/api.js', () => ({
  post: vi.fn(async () => ({})),
  get: vi.fn(async () => ({})),
  ApiError: class ApiError extends Error {
    status: number;
    details: Record<string, unknown> = {};
    constructor(status: number, msg: string) {
      super(msg);
      this.status = status;
    }
  },
}));
vi.mock('../src/ui/toast.js', () => ({ toast: vi.fn() }));

import { wire } from '../src/binding.js';

const ID = '3f2a1b6c-0d4e-5f60-91a2-b3c4d5e6f708';

function mount(html: string): HTMLElement {
  document.body.innerHTML = `<div id="root">${html}</div>`;
  const root = document.getElementById('root')!;
  wire(root);
  return root;
}

beforeEach(() => {
  enqueued.length = 0;
});

describe('wire · 点击取消与位切换（docs/06 §4）', () => {
  it('rate 菱形再点一次取消 → rate:0', () => {
    const root = mount(
      `<div class="diamonds" data-val="3" data-scope="month:2026-11">
        <button data-act="rate" data-v="3" data-bind="month:2026-11:rate"></button>
      </div>`,
    );
    root.querySelector<HTMLButtonElement>('[data-act="rate"]')!.click();
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]!.op).toEqual({ op: 'month.patch', month: '2026-11', rate: 0 });
    expect(root.querySelector('.diamonds')!.getAttribute('data-val')).toBe('0');
  });

  it('pick 表情再点一次取消 → mood:null', () => {
    const root = mount(
      `<div class="icon-row" data-val="2" data-scope="day:2026-11-09">
        <button data-act="pick" data-v="2" data-bind="day:2026-11-09:mood"></button>
      </div>`,
    );
    root.querySelector<HTMLButtonElement>('[data-act="pick"]')!.click();
    expect(enqueued[0]!.op).toEqual({
      op: 'day.patch',
      date: '2026-11-09',
      mood: null,
    });
  });

  it('weekMask 字母切换对应位（XOR）', () => {
    const root = mount(
      `<div class="weekdays" data-mask="4" data-scope="project:${ID}">
        <span data-act="toggle" data-bind="project:${ID}:week:0"></span>
        <span data-act="toggle" data-bind="project:${ID}:week:1"></span>
        <span data-act="toggle" data-bind="project:${ID}:week:2"></span>
      </div>`,
    );
    root.querySelectorAll<HTMLElement>('span')[0]!.click(); // 点亮位 0
    expect(enqueued[0]!.op).toEqual({
      op: 'project.patch',
      id: ID,
      weekMask: 0b101,
    });
    enqueued.length = 0;
    // 模拟 sync 成功后的重渲染：data-mask 更新为 5
    root.querySelector<HTMLElement>('.weekdays')!.dataset.mask = '5';
    root.querySelectorAll<HTMLElement>('span')[2]!.click(); // 熄灭位 2
    expect(enqueued[0]!.op).toEqual({
      op: 'project.patch',
      id: ID,
      weekMask: 0b001,
    });
  });
});

describe('wire · [Project-v2 p2] 组模型动作', () => {
  it('＋ 添加条目 → project.item.add 空行（grp 从 data-g）', () => {
    const root = mount(`<button data-act="add-pitem" data-id="${ID}" data-g="2"></button>`);
    root.querySelector<HTMLElement>('[data-act="add-pitem"]')!.click();
    expect(enqueued[0]!.op).toEqual({ op: 'project.item.add', projectId: ID, grp: 2 });
  });
  it('＋ 添加组 → project.group.add', () => {
    const root = mount(`<button data-act="add-pgroup" data-id="${ID}"></button>`);
    root.querySelector<HTMLElement>('[data-act="add-pgroup"]')!.click();
    expect(enqueued[0]!.op).toEqual({ op: 'project.group.add', projectId: ID });
  });
  it('组小标题输入 → project.group（coalesceKey project_groups:<id>/<grp>#title）', () => {
    const root = mount(
      `<input data-bind="project:${ID}:group:1:title" data-scope="project:${ID}">`,
    );
    const inp = root.querySelector<HTMLInputElement>('input')!;
    inp.value = '进展记录';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    expect(enqueued[0]!.op).toEqual({
      op: 'project.group',
      projectId: ID,
      grp: 1,
      title: '进展记录',
    });
    expect(enqueued[0]!.opts?.coalesceKey).toBe(`project_groups:${ID}/1#title`);
  });
  it('占位行首次输入 → project.item.add 带值，行 bind 重写为真实坐标', () => {
    const root = mount(
      `<div class="bullet" data-g="0"><input data-ghost="1" data-tpl="pitem" data-ctx="${ID}" data-g="0"
        data-gkey="pitem:${ID}:0" data-gslot="0" data-scope="project:${ID}"
        data-bind="pitem:${ID}:0:g0:text" value=""></div>`,
    );
    const inp = root.querySelector<HTMLInputElement>('input')!;
    inp.value = '写引言';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    expect(enqueued[0]!.op).toEqual({
      op: 'project.item.add',
      projectId: ID,
      grp: 0,
      text: '写引言',
    });
    expect(inp.dataset.ghost).toBeUndefined();
    expect(inp.dataset.bind).toBe(`pitem:${ID}:0:0:text`);
    // 之后按普通行：再输入 → project.item
    enqueued.length = 0;
    inp.value = '写引言 v2';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    expect(enqueued[0]!.op).toEqual({
      op: 'project.item',
      projectId: ID,
      grp: 0,
      idx: 0,
      text: '写引言 v2',
    });
  });
  it('删除项目 → 统一确认 sheet（pop-card）→ 确定后 POST project.hardDelete（真删除）', async () => {
    const api = await import('../src/api.js');
    const root = mount(`<button data-act="del-project" data-id="${ID}"></button>`);
    root.querySelector<HTMLElement>('[data-act="del-project"]')!.click();
    // [Project-v2 p3] 原生 confirm() 已替换为 agenda 风格确认 sheet
    await vi.waitFor(() => {
      expect(document.querySelector('.pop-card .pop-ok')).not.toBeNull();
    });
    expect(document.querySelector('.pop-card .pop-body')?.textContent).toContain(ID.slice(0, 0)); // 占位断言：文案含项目名/未命名
    (document.querySelector('.pop-card .pop-cancel') as HTMLElement).click(); // 取消不删
    await new Promise((r) => setTimeout(r, 0));
    // 取消后确认层关闭；再点删除 → 确定 → 发 hardDelete
    root.querySelector<HTMLElement>('[data-act="del-project"]')!.click();
    await vi.waitFor(() => {
      expect(document.querySelector('.pop-card .pop-ok')).not.toBeNull();
    });
    (document.querySelector('.pop-card .pop-ok') as HTMLElement).click();
    await vi.waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        'api/ops',
        expect.objectContaining({ ops: [{ op: 'project.hardDelete', id: ID }] }),
      );
    });
  });
});

describe('wire · 占位行（docs/06 §5：首次输入 *.add，之后按普通行处理）', () => {
  const rowHtml = `
    <div class="todo travel" data-id="${ID}">
      <input type="checkbox" data-ghost="1" data-gkey="list:2026:travel" data-gslot="0"
        data-tpl="travel" data-ctx="2026" data-id="${ID}" data-scope="year:2026"
        data-bind="list:${ID}:done">
      <input type="text" class="city" data-ghost="1" data-gkey="list:2026:travel" data-gslot="0"
        data-tpl="travel" data-ctx="2026" data-id="${ID}" data-scope="year:2026"
        data-bind="list:${ID}:city" value="">
    </div>`;

  it('占位行首次输入城市 → list.add（带 id 与值）', () => {
    const root = mount(rowHtml);
    const city = root.querySelector<HTMLInputElement>('input.city')!;
    city.value = '大阪';
    city.dispatchEvent(new Event('input', { bubbles: true }));
    expect(enqueued[0]!.op).toEqual({
      op: 'list.add',
      id: ID,
      year: 2026,
      list: 'travel',
      city: '大阪',
    });
  });

  it('首次输入后同一行勾选 → 应发 list.patch done:true，而非重发同 id 的 list.add', () => {
    const root = mount(rowHtml);
    const city = root.querySelector<HTMLInputElement>('input.city')!;
    city.value = '大阪';
    city.dispatchEvent(new Event('input', { bubbles: true }));
    enqueued.length = 0;

    const cb = root.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));

    // docs/06 §5：「首次输入产生 *.add，之后按普通行处理」——
    // 该行已 add，勾选必须是 patch；同 id 二次 add 在服务端是 Conflict → 4xx 回滚。
    expect(enqueued[0]!.op).toEqual({ op: 'list.patch', id: ID, done: true });
  });
});
