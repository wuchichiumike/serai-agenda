/**
 * 顶栏保存状态（docs/06 §9）：已保存 / 保存中… / 离线，稍后重试 / 保存失败。
 */

import { onLangChange, t } from '../i18n/index.js';
import * as sync from '../sync.js';
import type { Status } from '../sync.js';

const TEXT_KEY: Record<Status, string> = {
  saved: 'status.saved',
  saving: 'status.saving',
  offline: 'status.offline',
  error: 'status.error',
};

export function mount(): void {
  const el = document.getElementById('saveStatus');
  if (!el) return;
  let last: Status = 'saved';
  const paint = (): void => {
    el.className = `save-status${last === 'saved' ? '' : ` ${last}`}`;
    el.textContent = t(TEXT_KEY[last]);
  };
  sync.onStatus((s) => {
    last = s;
    paint();
  });
  onLangChange(paint);
}
