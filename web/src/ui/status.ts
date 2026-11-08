/**
 * 顶栏保存状态（docs/06 §9）：已保存 / 保存中… / 离线，稍后重试 / 保存失败。
 */

import * as sync from '../sync.js';
import type { Status } from '../sync.js';

const TEXT: Record<Status, string> = {
  saved: '已保存',
  saving: '保存中…',
  offline: '离线，稍后重试',
  error: '保存失败',
};

export function mount(): void {
  const el = document.getElementById('saveStatus');
  if (!el) return;
  sync.onStatus((s) => {
    el.className = `save-status${s === 'saved' ? '' : ` ${s}`}`;
    el.textContent = TEXT[s];
  });
}
