/**
 * [MonthUx-sync] 保存失败 banner（需求③，docs/06 §9）。
 * [MonthUx-fixR456] R6：显隐由 sync「存在未确认写入」派生态驱动——offline
 * （网络失败进退避重试）起显示，跨重试 saving / 用户新输入持续保持，
 * 直到某次 flush 确认 saved（或 4xx 回滚 / 401 废弃等明确终态）才隐藏。
 * 正常保存路径（saved→saving→saved）无未确认态，banner 不闪现。
 */

import * as sync from '../sync.js';
import { onLangChange, t } from '../i18n/index.js';

export const BANNER_ID = 'saveBanner';

export function mount(): void {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(BANNER_ID)) {
    const el = document.createElement('div');
    el.id = BANNER_ID;
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  const paint = (): void => {
    const node = document.getElementById(BANNER_ID);
    if (!node) return;
    node.className = sync.hasUnconfirmedWrites() ? 'save-banner show' : 'save-banner';
    node.textContent = t('status.offlineBanner');
  };
  sync.onStatus(paint); // saved/saving/offline/error 跃迁（成功/终态在 sync 内清未确认态）
  sync.onUnconfirmedWrites(paint);
  onLangChange(paint);
}
