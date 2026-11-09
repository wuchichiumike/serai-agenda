// @vitest-environment happy-dom
/**
 * [UI-tweak] 最近修改页：不再渲染「加载更多」指示文案（activity.loadMore 保留在
 * 目录但页面零引用）；列表尾部是静默 IntersectionObserver 哨兵。
 */

import { describe, expect, it, vi } from 'vitest';

function makeItems(n: number): unknown[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `c${i}`,
    at: 1730000000000 + i,
    source: 'web',
    summary: `change ${i}`,
    undoable: true,
  }));
}

vi.mock('../src/api.js', () => ({
  get: vi.fn(async () => ({ items: makeItems(30) })),
  post: vi.fn(async () => ({})),
  ApiError: class ApiError extends Error {},
}));
vi.mock('../src/binding.js', () => ({
  errMsg: (e: unknown) => String(e),
  undoChange: vi.fn(async () => {}),
}));
vi.mock('../src/ui/toast.js', () => ({ toast: vi.fn() }));

import { render } from '../src/panels/activity.js';

describe('[UI-tweak] activity 无「加载更多」指示', () => {
  it('render() 输出不含 loadMore 文案，含静默哨兵', async () => {
    const html = await render();
    expect(html).not.toContain('向下滚动加载更多');
    expect(html).not.toContain('activity.loadMore');
    expect(html).toContain('id="activitySentinel"');
    expect(html).toContain('id="activityList"');
    // 30 行都渲染
    expect((html.match(/class="activity-row"/g) ?? []).length).toBe(30);
  });
});
