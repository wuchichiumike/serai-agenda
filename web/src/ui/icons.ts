/**
 * 图标（prototype app.js 的 icons 段原样迁移，docs/06 移植原则）。
 */

import { t, type TKey } from '../i18n/index.js';
import { zh } from '../i18n/zh.js';

const svg = (inner: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

const face = (mouth: string): string =>
  svg(
    `<circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r=".7" fill="currentColor"/><circle cx="15" cy="10" r=".7" fill="currentColor"/>${mouth}`,
  );

export const MOODS: readonly string[] = [
  face('<path d="M7.8 13.5h8.4a4.2 4.2 0 0 1-8.4 0z"/>'),
  face('<path d="M8.5 14.5q3.5 3 7 0"/>'),
  face('<path d="M9 15.2h6"/>'),
  face('<path d="M8.5 16.5q3.5-3 7 0"/>'),
  svg(
    '<circle cx="12" cy="12" r="9"/><path d="M7.5 8.2l2.6 1.1M16.5 8.2l-2.6 1.1"/><circle cx="9" cy="10.8" r=".7" fill="currentColor"/><circle cx="15" cy="10.8" r=".7" fill="currentColor"/><path d="M8.5 16.4l7-1.6"/>',
  ),
];

const cloudPath =
  '<path d="M7 18h10a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.6-1A4 4 0 0 0 7 18z"/>';

export const WEATHER: readonly string[] = [
  svg(
    '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
  ),
  svg(
    '<circle cx="9" cy="8" r="3"/><path d="M9 2.5v1M3.5 8h1M5 4l.8.8M13 4l-.8.8"/><path d="M9 20h8a3 3 0 0 0 .3-6 4.2 4.2 0 0 0-8-.8A3.4 3.4 0 0 0 9 20z" fill="var(--card)"/>',
  ),
  svg(cloudPath),
  svg(
    '<path d="M7 14h10a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.6-1A4 4 0 0 0 7 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/>',
  ),
  svg(
    '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M10 4.5l2 1.5 2-1.5M10 19.5l2-1.5 2 1.5"/>',
  ),
];

const moodKeys = [0, 1, 2, 3, 4].map((i) => `icons.mood.${i}`) as TKey[];
const weatherKeys = [0, 1, 2, 3, 4].map((i) => `icons.weather.${i}`) as TKey[];

/** 兼容导出：zh tooltip 名（数据源 = i18n 目录，组件应改用 moodNames()/weatherNames()） */
export const MOOD_CN: readonly string[] = moodKeys.map((k) => zh[k]);
export const WEATHER_CN: readonly string[] = weatherKeys.map((k) => zh[k]);

/** 当前语言的心情 / 天气 tooltip 名（渲染时调用，语言切换后重渲染生效） */
export const moodNames = (): string[] => moodKeys.map((k) => t(k));
export const weatherNames = (): string[] => weatherKeys.map((k) => t(k));
