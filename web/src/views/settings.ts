/**
 * 设置页（#/settings）：「语言」+「外观主题」两组单选（[Night1-theme]）。
 * 点击即 setLang / setTheme + 持久化 + 全局重渲染（main.ts 订阅）。
 * 语言 label 是语言自称（中文/English），不翻译；主题 label 走 i18n。
 */

import type { Route } from '../router.js';
import { getLang, LANGS, t } from '../i18n/index.js';
import { getTheme, THEMES } from '../theme.js';
import { esc } from '../ui/widgets.js';

function langGroup(): string {
  const cur = getLang();
  return `<div class="settings-opts">${LANGS.map(
    (l) =>
      `<button type="button" class="settings-opt ${l.code === cur ? 'on' : ''}" data-act="set-lang" data-lang="${l.code}" role="radio" aria-checked="${l.code === cur}">${esc(l.label)}</button>`,
  ).join('')}</div>`;
}

function themeGroup(): string {
  const cur = getTheme();
  return `<div class="settings-opts settings-theme">${THEMES.map(
    (th) =>
      `<button type="button" class="settings-opt theme-swatch theme-${th.code} ${th.code === cur ? 'on' : ''}" data-act="set-theme" data-theme-code="${th.code}" role="radio" aria-checked="${th.code === cur}"><span class="swatch" aria-hidden="true"></span>${esc(t(th.labelKey))}</button>`,
  ).join('')}</div>`;
}

function bodyHtml(): string {
  return `
  <div class="sheet settings-sheet">
    <div class="sheet-title">${t('settings.title')}</div>
    <div class="settings-group">
      <div class="settings-label">${t('settings.theme')}</div>
      ${themeGroup()}
      <div class="muted settings-hint">${t('settings.themeHint')}</div>
    </div>
    <div class="settings-group">
      <div class="settings-label">${t('settings.language')}</div>
      ${langGroup()}
      <div class="muted settings-hint">${t('settings.langHint')}</div>
    </div>
  </div>`;
}

export async function render(_route: Route): Promise<string> {
  return bodyHtml();
}

/** 手机版：同款 sheet，单列 */
export async function renderMobile(_route: Route): Promise<string> {
  return bodyHtml();
}
