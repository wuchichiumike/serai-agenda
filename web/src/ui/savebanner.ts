/**
 * [MonthUx-sync] 保存失败 banner（需求③，docs/06 §9）。
 * sync 状态机进入 offline（网络失败、指数退避自动重试期）时，页面顶部显示
 * 固定 banner「未能保存，正在自动重试…」；回到 saved 自动隐藏。
 * 4xx（error）沿用既有 toast + 回滚，不弹 banner；saving 不打扰。
 */

import * as sync from '../sync.js';
import type { Status } from '../sync.js';
import { onLangChange, t } from '../i18n/index.js';

export const BANNER_ID = 'saveBanner';

export function mount(): void {
  if (typeof document === 'undefined') return;
  let el = document.getElementById(BANNER_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = BANNER_ID;
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  let last: Status = 'saved';
  const paint = (): void => {
    const node = document.getElementById(BANNER_ID);
    if (!node) return;
    node.className = last === 'offline' ? 'save-banner show' : 'save-banner';
    node.textContent = t('status.offlineBanner');
  };
  sync.onStatus((s) => {
    last = s;
    paint();
  });
  onLangChange(paint);
}
