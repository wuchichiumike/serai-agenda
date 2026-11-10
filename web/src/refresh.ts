/**
 * [MonthUx-sync] 多设备自动刷新（需求④，docs/06 §3）。
 * SSE change → store.invalidate(scopes) 后当前视图自动重渲染：
 * - 焦点在被失效 scope 的输入框内 → 先等 sync.flush() 把未落库的编辑发出去，
 *   再重渲染（输入内容与光标由 main.captureFocus/restoreFocus 恢复，不丢字）；
 * - 其余情况沿用 affectsRoute 判定，受影响即重渲染。
 * 原聚焦输入框旁的「有新的修改」手动刷新小提示已删除（需求②），也不提供其它手动刷新入口。
 */

import type { Route } from './router.js';

export interface RefreshDeps {
  /** 当前路由（重渲染时刻重新取——flush 期间用户可能已导航） */
  currentRoute: () => Route;
  /** 重渲染当前视图 */
  renderRoute: (r: Route) => void;
  /** 落库未保存的编辑（sync.flush；网络失败时其自身退避重试，不抛错） */
  flush: () => Promise<void>;
  /** 焦点输入框的 data-scope（无焦点 / 非绑定控件 → null） */
  focusedScope: () => string | null;
  /** 失效 scope 是否影响当前路由视图 */
  affectsRoute: (r: Route, scopes: string[]) => boolean;
}

/** 生成 store.onInvalidate 的处理器（依赖注入，供单测替换） */
export function makeInvalidateHandler(deps: RefreshDeps): (scopes: string[]) => void {
  const rerenderIfAffected = (scopes: string[]): void => {
    const r = deps.currentRoute();
    if (deps.affectsRoute(r, scopes)) deps.renderRoute(r);
  };
  return (scopes) => {
    const focusScope = deps.focusedScope();
    if (focusScope && scopes.includes(focusScope)) {
      // 正在输入的框其 scope 被别的来源改了：编辑先落库，再自动重渲染；
      // flush 失败（offline 退避期）同样重渲染——restoreFocus 保住输入中的文字
      const done = (): void => rerenderIfAffected(scopes);
      void deps.flush().then(done, done);
      return;
    }
    rerenderIfAffected(scopes);
  };
}
