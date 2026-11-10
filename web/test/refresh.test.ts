/**
 * [MonthUx-sync] 需求④ 单测：refresh.makeInvalidateHandler（SSE 失效 → 自动重渲染）。
 * - 焦点在被失效 scope 的输入框内：先 sync.flush() 落库、后重渲染（顺序断言），
 *   不丢未保存输入（焦点/内容由 main.restoreFocus 恢复）；
 * - flush 失败（offline 退避期）同样重渲染，不卡死、不弹手动刷新；
 * - 焦点不在失效 scope / 无焦点：affectsRoute 真 → 立即重渲染且不 flush；
 * - affectsRoute 假 → 不重渲染；
 * - 重渲染取「当下」路由（flush 期间用户可能已导航）。
 */

import { describe, expect, it } from 'vitest';
import { makeInvalidateHandler } from '../src/refresh.js';
import type { RefreshDeps } from '../src/refresh.js';
import type { Route } from '../src/router.js';

function makeDeps(over: Partial<RefreshDeps> = {}): { deps: RefreshDeps; order: string[] } {
  const order: string[] = [];
  const deps: RefreshDeps = {
    currentRoute: () => ({ view: 'day', date: '2026-11-09' }),
    renderRoute: (r) => void order.push(`render:${r.view}`),
    flush: () => {
      order.push('flush');
      return Promise.resolve();
    },
    focusedScope: () => null,
    affectsRoute: (_r, scopes) => scopes.some((s) => s.startsWith('day:')),
    ...over,
  };
  return { deps, order };
}

describe('refresh.makeInvalidateHandler（需求④ 多设备自动刷新）', () => {
  it('焦点在被失效 scope 的输入框：先 flush 落库，完成后才重渲染', async () => {
    let resolveFlush: () => void = () => {};
    const { deps, order } = makeDeps({
      focusedScope: () => 'day:2026-11-09',
      flush: () => {
        order.push('flush');
        return new Promise<void>((r) => {
          resolveFlush = r;
        });
      },
    });
    makeInvalidateHandler(deps)(['day:2026-11-09']);
    expect(order).toEqual(['flush']); // 落库前不得重渲染（不丢未保存输入）
    resolveFlush();
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['flush', 'render:day']);
  });

  it('flush 失败（offline 退避期）也照常重渲染，不吞掉远端改动', async () => {
    const { deps, order } = makeDeps({
      focusedScope: () => 'day:2026-11-09',
      flush: () => {
        order.push('flush');
        return Promise.reject(new Error('net down'));
      },
    });
    makeInvalidateHandler(deps)(['day:2026-11-09']);
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['flush', 'render:day']);
  });

  it('焦点输入框的 scope 未被失效：立即重渲染，不触发 flush', () => {
    const { deps, order } = makeDeps({ focusedScope: () => 'day:2026-11-10' });
    makeInvalidateHandler(deps)(['day:2026-11-09']);
    expect(order).toEqual(['render:day']);
  });

  it('无焦点且 affectsRoute 真：立即重渲染，不 flush', () => {
    const { deps, order } = makeDeps();
    makeInvalidateHandler(deps)(['day:2026-11-09', 'month:2026-11']);
    expect(order).toEqual(['render:day']);
  });

  it('affectsRoute 假：不重渲染', () => {
    const { deps, order } = makeDeps();
    makeInvalidateHandler(deps)(['year:2026']);
    expect(order).toEqual([]);
  });

  it('flush 期间导航切了路由：重渲染落在「当下」路由上', async () => {
    let route: Route = { view: 'day', date: '2026-11-09' };
    const { deps, order } = makeDeps({
      focusedScope: () => 'day:2026-11-09',
      flush: async () => {
        order.push('flush');
        route = { view: 'month', date: '2026-11' };
      },
      currentRoute: () => route,
      affectsRoute: (r, scopes) =>
        r.view === 'day'
          ? scopes.includes(`day:${r.date}`)
          : r.view === 'month'
            ? scopes.includes(`month:${r.date}`)
            : false,
    });
    makeInvalidateHandler(deps)(['day:2026-11-09']);
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['flush']); // 当下路由（month）不受 day: 失效影响 → 不重渲染
  });

  it('失效 scope 命中月视图且无焦点：自动重渲染月视图', () => {
    const { deps, order } = makeDeps({
      currentRoute: () => ({ view: 'month', date: '2026-11' }),
      affectsRoute: (_r, scopes) => scopes.includes('month:2026-11'),
    });
    makeInvalidateHandler(deps)(['month:2026-11']);
    expect(order).toEqual(['render:month']);
  });
});
