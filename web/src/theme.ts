/**
 * [Night1-theme] 主题运行时（原 A/B/C 三套；[Themes] 增补 d–h 共八套）。
 * 主题只切换 <html data-theme> 属性 + localStorage 'sa.theme' 持久化；
 * DOM 结构与类名完全不变（SPEC §0），色值真源在 styles.css 的变量组。
 * 浏览器状态栏配色（index.html 的 theme-color meta）随主题联动。
 * 模式与 i18n/index.ts 的 setLang/onLangChange 一致：订阅方负责重渲染。
 */

export type Theme = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h';

export const THEMES: readonly { code: Theme; labelKey: string }[] = [
  { code: 'a', labelKey: 'theme.paper' },
  { code: 'b', labelKey: 'theme.frost' },
  { code: 'c', labelKey: 'theme.night' },
  { code: 'd', labelKey: 'theme.oatlinen' },
  { code: 'e', labelKey: 'theme.watercolor' },
  { code: 'f', labelKey: 'theme.bamboo' },
  { code: 'g', labelKey: 'theme.sakura' },
  { code: 'h', labelKey: 'theme.tweed' },
];

const THEME_CODES = new Set<string>(THEMES.map((t) => t.code));

/** 字符串是否为已注册主题码（事件委托入口的运行时校验） */
export function isTheme(s: string): s is Theme {
  return THEME_CODES.has(s);
}

/** 浏览器 UI（状态栏/工具栏）取各主题 --paper 值；默认主题 = 现网 #f7f3ea */
export const THEME_COLORS: Record<Theme, string> = {
  a: '#f7f3ea',
  b: '#eef2f6',
  c: '#14120f',
  d: '#f1ece2',
  e: '#e9f0ee',
  f: '#f1f2e3',
  g: '#f9eef0',
  h: '#12171f',
};

const THEME_KEY = 'sa.theme';

function readTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v && THEME_CODES.has(v)) return v as Theme;
  } catch {
    /* 无 localStorage 环境（node / 隐私模式）→ 默认米纸 */
  }
  return 'a';
}

let theme: Theme = readTheme();
const listeners = new Set<(t: Theme) => void>();

export function getTheme(): Theme {
  return theme;
}

/** 写 html[data-theme] 与 theme-color meta（无 document 环境安全跳过） */
function applyDom(t: Theme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[t]);
}

/** 启动时调用：把已持久化的主题应用到 <html>（index.html 内联脚本的兜底） */
export function initTheme(): void {
  applyDom(theme);
}

export function setTheme(t: Theme): void {
  if (t === theme) return;
  theme = t;
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    /* 持久化失败不阻断切换 */
  }
  applyDom(t);
  for (const fn of [...listeners]) fn(t);
}

/** 订阅主题切换，返回取消订阅函数 */
export function onThemeChange(fn: (t: Theme) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
