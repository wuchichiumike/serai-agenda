// @vitest-environment happy-dom
/**
 * [UI-tweak] wire 层 add-moment 行为单测：
 * 点击「＋ 添加」→ enqueue year.patch（moments 以「· 」起头 / 在现值后续接
 * '\n· '），乐观更新 store.patchLocal，textarea 聚焦且光标移到文末。
 * mock 模式抄 wire.test.ts。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const enqueued: { op: unknown; opts?: Record<string, unknown> }[] = [];
const patches: ((y: Record<string, unknown>) => void)[] = [];
let peeked: Record<string, unknown> | undefined;

vi.mock('../src/sync.js', () => ({
  enqueue: (op: unknown, opts?: Record<string, unknown>) => {
    enqueued.push({ op, ...(opts !== undefined ? { opts } : {}) });
  },
  flush: vi.fn(async () => {}),
  init: vi.fn(),
}));
vi.mock('../src/store.js', () => ({
  peek: () => peeked,
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
  patchLocal: (_scope: string, fn: (y: Record<string, unknown>) => void) => {
    patches.push(fn);
  },
  invalidate: vi.fn(),
  projects: vi.fn(async () => []),
  loadScope: vi.fn(async () => undefined),
  marks: vi.fn(async () => new Set<string>()),
  subscribeRerender: vi.fn(),
  year: vi.fn(async () => ({})),
}));
vi.mock('../src/router.js', () => ({
  go: vi.fn(),
  currentRoute: () => ({ view: 'review', date: '2026' }),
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

function mount(initial = ''): HTMLElement {
  document.body.innerHTML = `
    <div id="root">
      <div class="sheet">
        <div class="sheet-title">难忘的瞬间</div>
        <textarea data-bind="year:2026:moments" data-scope="year:2026">${initial}</textarea>
        <button class="add-row" data-act="add-moment">＋ 添加</button>
      </div>
    </div>`;
  const root = document.getElementById('root')!;
  wire(root);
  return root;
}

beforeEach(() => {
  enqueued.length = 0;
  patches.length = 0;
  peeked = undefined;
});

describe('wire · add-moment（[UI-tweak] 难忘的瞬间添加按钮）', () => {
  it('空 moments：点击 → year.patch moments 以「· 」起头 + 乐观更新 + 聚焦', () => {
    peeked = { moments: '' };
    const root = mount();
    root.querySelector<HTMLButtonElement>('[data-act="add-moment"]')!.click();
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]!.op).toEqual({ op: 'year.patch', year: 2026, moments: '· ' });
    expect(enqueued[0]!.opts).toMatchObject({ debounceMs: 0, scope: 'year:2026' });
    // 乐观更新：applyLocal 走 store.patchLocal 写 moments
    const y: Record<string, unknown> = { moments: '' };
    patches.forEach((fn) => fn(y));
    expect(y.moments).toBe('· ');
    // textarea 同步显示新值、聚焦、光标在文末
    const ta = root.querySelector('textarea')!;
    expect(ta.value).toBe('· ');
    expect(document.activeElement).toBe(ta);
    expect(ta.selectionStart).toBe(2);
  });

  it('已有 moments：续接「\\n· 」项目符号（textarea 现值为基底）', () => {
    peeked = { moments: '· 看完一场好电影' };
    const root = mount('· 看完一场好电影');
    root.querySelector<HTMLButtonElement>('[data-act="add-moment"]')!.click();
    expect(enqueued[0]!.op).toEqual({
      op: 'year.patch',
      year: 2026,
      moments: '· 看完一场好电影\n· ',
    });
    const y: Record<string, unknown> = { moments: '· 看完一场好电影' };
    patches.forEach((fn) => fn(y));
    expect(y.moments).toBe('· 看完一场好电影\n· ');
    const ta = root.querySelector('textarea')!;
    expect(ta.value).toBe('· 看完一场好电影\n· ');
    expect(ta.selectionStart).toBe(ta.value.length);
  });

  it('连点两次（SSE 失效缓存竞态回归）：第二条续接不丢失', () => {
    // 竞态场景：第一次点击后 store 缓存被 SSE 失效（peek 返回 undefined），
    // 必须以 textarea 现值为基底追加，否则连点只留一条。
    peeked = undefined;
    const root = mount();
    const btn = root.querySelector<HTMLButtonElement>('[data-act="add-moment"]')!;
    btn.click();
    btn.click();
    expect(enqueued.map((e) => (e.op as { moments: string }).moments)).toEqual(['· ', '· \n· ']);
    expect(root.querySelector('textarea')!.value).toBe('· \n· ');
  });

  it('store 无缓存时按空串起头', () => {
    peeked = undefined;
    const root = mount();
    root.querySelector<HTMLButtonElement>('[data-act="add-moment"]')!.click();
    expect(enqueued[0]!.op).toEqual({ op: 'year.patch', year: 2026, moments: '· ' });
  });
});
