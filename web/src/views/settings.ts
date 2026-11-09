/**
 * 设置页（#/settings）：目前只有「语言」单选组。
 * 点击即 setLang + 持久化 + 全局重渲染（main.ts 订阅 onLangChange）。
 * 语言 label 是语言自称（中文/English），不翻译。
 */

import type { Route } from '../router.js';
import { getLang, LANGS, t } from '../i18n/index.js';
import { esc } from '../ui/widgets.js';

function langGroup(): string {
  const cur = getLang();
  return `<div class="settings-opts">${LANGS.map(
    (l) =>
      `<button type="button" class="settings-opt ${l.code === cur ? 'on' : ''}" data-act="set-lang" data-lang="${l.code}" role="radio" aria-checked="${l.code === cur}">${esc(l.label)}</button>`,
  ).join('')}</div>`;
}

export async function render(_route: Route): Promise<string> {
  return `
  <div class="sheet settings-sheet">
    <div class="sheet-title">${t('settings.title')}</div>
    <div class="settings-group">
      <div class="settings-label">${t('settings.language')}</div>
      ${langGroup()}
      <div class="muted settings-hint">${t('settings.langHint')}</div>
    </div>
  </div>`;
}

/** 手机版：同款 sheet，单列 */
export async function renderMobile(_route: Route): Promise<string> {
  return `
  <div class="sheet settings-sheet">
    <div class="sheet-title">${t('settings.title')}</div>
    <div class="settings-group">
      <div class="settings-label">${t('settings.language')}</div>
      ${langGroup()}
      <div class="muted settings-hint">${t('settings.langHint')}</div>
    </div>
  </div>`;
}
