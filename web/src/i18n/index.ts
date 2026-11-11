/**
 * i18n 运行时：t() 查表 + 插值、语言读写（localStorage 'sa.lang'）、
 * 语言变更订阅、日期本地化辅助（星期名 / 月名 / fmtDateLabel）。
 *
 * 加第三种语言三步：① 复制 en.ts 为新目录文件（结构 = zh.ts）；
 * ② 在 LANGS 注册 {code,label}；③ 补 WEEKDAYS / MONTHS 数组并加入 CATALOGS。
 */

import { parseYmd, weekdaySundayFirst } from '@serai-agenda/shared/dates';
import { zh } from './zh.js';
import { zhtw } from './zhtw.js';
import { ja } from './ja.js';
import { ko } from './ko.js';
import { en } from './en.js';
import { es } from './es.js';
import { fr } from './fr.js';

export type Lang = 'zh' | 'zhtw' | 'ja' | 'ko' | 'en' | 'es' | 'fr';

/** 目录类型：与源语言 zh 的 key 完全对齐（漏译编译不过） */
export type Catalog<T> = { [K in keyof T]: string };

export const CATALOGS: Record<Lang, Catalog<typeof zh>> = { zh, zhtw, ja, ko, en, es, fr };

export type TKey = keyof typeof zh;

const LANG_KEY = 'sa.lang';

/** 语言列表（加语言只改这里 + 新目录文件）；label 是语言自称，不翻译 */
export const LANGS: readonly { code: Lang; label: string }[] = [
  { code: 'zh', label: '中文' },
  { code: 'zhtw', label: '繁體中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
];

const LANG_CODES = new Set<string>(LANGS.map((l) => l.code));

/** 字符串是否为已注册语言码（事件委托等入口的运行时校验，加语言零改动） */
export function isLang(s: string): s is Lang {
  return LANG_CODES.has(s);
}

/** 系统语言标签 → 已注册语言码（zh-Hant/zh-TW/zh-HK → zhtw；无法识别返回 null） */
export function matchLang(tag: string): Lang | null {
  const t = String(tag).toLowerCase().replace(/_/g, '-');
  if (t.startsWith('zh')) return /hant|tw|hk|mo/.test(t) ? 'zhtw' : 'zh';
  if (t.startsWith('ja')) return 'ja';
  if (t.startsWith('ko')) return 'ko';
  if (t.startsWith('es')) return 'es';
  if (t.startsWith('fr')) return 'fr';
  if (t.startsWith('en')) return 'en';
  return null;
}

/** 从系统语言挑第一个能匹配的；都不匹配回退英文（浏览器/Node 无 navigator 时也用英文） */
export function detectLang(): Lang {
  if (typeof navigator === 'undefined') return 'en';
  const nav = navigator as Navigator & { languages?: readonly string[] };
  const list = nav.languages && nav.languages.length ? nav.languages : [nav.language];
  for (const tag of list) {
    if (!tag) continue;
    const m = matchLang(tag);
    if (m) return m;
  }
  return 'en';
}

/**
 * 语言取值：用户显式选择（localStorage 'sa.lang'）优先；
 * 否则按系统语言匹配，匹配不到回退英文（不再默认中文）。
 * 只持久化显式选择，故系统语言变化在下次加载时会生效。
 */
function readLang(): Lang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v && LANG_CODES.has(v)) return v as Lang;
  } catch {
    /* 无 localStorage 环境（node / 隐私模式）→ 走系统语言检测 */
  }
  return detectLang();
}

let lang: Lang = readLang();
const listeners = new Set<(l: Lang) => void>();

export function getLang(): Lang {
  return lang;
}

export function setLang(l: Lang): void {
  if (l === lang) return;
  lang = l;
  try {
    localStorage.setItem(LANG_KEY, l);
  } catch {
    /* 持久化失败不阻断切换 */
  }
  for (const fn of [...listeners]) fn(l);
}

/** 订阅语言切换，返回取消订阅函数 */
export function onLangChange(fn: (l: Lang) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export type TParams = Record<string, string | number>;

function lookup(key: string, l: Lang): string | undefined {
  const cat = CATALOGS[l] as Record<string, string | undefined>;
  const v = cat[key];
  if (v !== undefined) return v;
  return (zh as Record<string, string | undefined>)[key];
}

/** 取当前语言的文案；zh 缺 key 时返回 key 本身并 console.warn */
export function t(key: TKey | (string & {}), params?: TParams, l: Lang = lang): string {
  const raw = lookup(key, l);
  if (raw === undefined) {
    console.warn(`[i18n] missing key: ${key}`);
    return key;
  }
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, k: string) =>
    k in params ? String(params[k]) : m,
  );
}

/* —— 日期本地化辅助 —— */

/** 周日起始的星期短名 */
export const WEEKDAYS: Record<Lang, readonly string[]> = {
  zh: ['日', '一', '二', '三', '四', '五', '六'],
  zhtw: ['日', '一', '二', '三', '四', '五', '六'],
  ja: ['日', '月', '火', '水', '木', '金', '土'],
  ko: ['일', '월', '화', '수', '목', '금', '토'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  es: ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'],
  fr: ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'],
};

/** 月名 */
export const MONTHS: Record<Lang, readonly string[]> = {
  zh: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
  zhtw: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
  ja: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
  ko: ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'],
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  es: [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ],
  fr: [
    'janvier',
    'février',
    'mars',
    'avril',
    'mai',
    'juin',
    'juillet',
    'août',
    'septembre',
    'octobre',
    'novembre',
    'décembre',
  ],
};

export const weekdaysCur = (l: Lang = lang): readonly string[] => WEEKDAYS[l];
export const monthsCur = (l: Lang = lang): readonly string[] => MONTHS[l];

/** 当前语言第 i 个星期短名（0=周日） */
export const wdAt = (i: number, l: Lang = lang): string => WEEKDAYS[l][i] as string;
/** 当前语言第 m（1-12）个月名 */
export const monthAt = (m: number, l: Lang = lang): string => MONTHS[l][m - 1] as string;

/** 'YYYY-MM-DD' → 当前语言的周几短标签（zh '周三' / en 'Wed'） */
export function weekdaySundayLabel(date: string, l: Lang = lang): string {
  const p = parseYmd(date);
  if (!p) return '';
  return t('day.weekdayShort', { wd: WEEKDAYS[l][weekdaySundayFirst(p.year, p.month, p.day)] as string }, l);
}

/** 相对日名（今天/明天/…），不在范围返回 '' */
export function relNameOf(date: string, today: string, l: Lang = lang): string {
  const a = parseYmd(date);
  const t0 = parseYmd(today);
  if (!a || !t0) return '';
  const diff = Math.round(
    (Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(t0.year, t0.month - 1, t0.day)) / 864e5,
  );
  const keys: Record<number, TKey> = {
    0: 'common.today',
    1: 'common.tomorrow',
    2: 'common.dayAfter',
    [-1]: 'common.yesterday',
    [-2]: 'common.dayBefore',
  };
  const k = keys[diff];
  return k === undefined ? '' : (CATALOGS[l][k] as string);
}

/** 全角括号排版的语言（中日文）；ko 用半角括号 + 空格 */
const FULLWIDTH = new Set<Lang>(['zh', 'zhtw', 'ja']);

/**
 * 日期标签，按语言习惯：
 * zh '11月10日 周二（明天）'；zhtw '11月10日 週二（明天）'；
 * ja '11/10 火（明日）'；ko '11/10 화 (내일)'；en '11/10 Tue (tomorrow)'；
 * es/fr 日用月前 '10/11 mar (mañana)' / '10/11 mar. (demain)'。
 * today 为空则不带相对名。
 */
export function fmtDateLabel(date: string, today: string, l: Lang = lang): string {
  const p = parseYmd(date);
  if (!p) return date;
  const wd = WEEKDAYS[l][weekdaySundayFirst(p.year, p.month, p.day)] as string;
  let base: string;
  if (l === 'zh') base = `${p.month}月${p.day}日 周${wd}`;
  else if (l === 'zhtw') base = `${p.month}月${p.day}日 週${wd}`;
  else if (l === 'ja') base = `${p.month}/${p.day} ${wd}`;
  else if (l === 'ko') base = `${p.month}/${p.day} ${wd}`;
  else if (l === 'es' || l === 'fr') base = `${p.day}/${p.month} ${wd}`;
  else base = `${p.month}/${p.day} ${wd}`;
  const rel = today ? relNameOf(date, today, l) : '';
  if (!rel) return base;
  // 拉丁语系括号内相对名小写（en "11/10 Tue (tomorrow)"），独立展示时保持标题式大写
  if (FULLWIDTH.has(l)) return `${base}（${rel}）`;
  return `${base} (${rel.toLowerCase()})`;
}
