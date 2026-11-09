/**
 * [Project-v2 p3] 统一确认弹层（agenda 风格 .pop-card：米纸卡 + 1px 暖灰描边 +
 * 现有圆角阴影变量；桌面居中卡片、移动底部弹出，同一 DOM 双 CSS）。
 * 项目页所有原生 confirm() 的替代品；activity 页 UndoConflict force 确认保持现状。
 */

import { t } from '../i18n/index.js';
import { esc } from './widgets.js';

export type ConfirmSpec = {
  title: string;
  body: string;
  /** 主按钮文案（如「彻底删除」） */
  ok: string;
  danger?: boolean;
};

export function openConfirm(spec: ConfirmSpec): Promise<boolean> {
  return new Promise((resolve) => {
    const scrim = document.createElement('div');
    scrim.className = 'pop-scrim';
    const card = document.createElement('div');
    card.className = 'pop-card show';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.innerHTML = `<div class="grabber"></div>
      <div class="pop-head">${esc(spec.title)}</div>
      <div class="pop-body">${esc(spec.body)}</div>
      <div class="pop-btns">
        <button type="button" class="ghost pop-cancel">${esc(t('project.cancel'))}</button>
        <button type="button" class="primary${spec.danger ? ' danger' : ''} pop-ok">${esc(spec.ok)}</button>
      </div>`;
    document.body.appendChild(scrim);
    document.body.appendChild(card);
    const done = (v: boolean): void => {
      document.removeEventListener('keydown', onKey);
      scrim.remove();
      card.remove();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') done(false);
    };
    document.addEventListener('keydown', onKey);
    scrim.addEventListener('click', () => done(false));
    card.querySelector('.pop-cancel')?.addEventListener('click', () => done(false));
    card.querySelector('.pop-ok')?.addEventListener('click', () => done(true));
    card.querySelector<HTMLElement>('.pop-ok')?.focus();
  });
}
