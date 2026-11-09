/**
 * i18n 语言库单测（[i18n]）：
 * - parity：en 与 zh key 集合完全一致（运行时遍历）；
 * - t() 插值 / 缺 key 兜底（返回 key + console.warn）；
 * - setLang 持久化（localStorage 'sa.lang'）+ onLangChange 触发；
 * - 日期本地化辅助 fmtDateLabel / WEEKDAYS / MONTHS。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CATALOGS,
  fmtDateLabel,
  getLang,
  LANGS,
  monthAt,
  onLangChange,
  setLang,
  t,
  wdAt,
  WEEKDAYS,
  MONTHS,
} from '../src/i18n/index.js';
import { zh } from '../src/i18n/zh.js';

// Node 全局 localStorage 在测试环境可能是无方法对象，换成内存实现
function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as unknown as Storage;
}
Object.defineProperty(globalThis, 'localStorage', {
  value: makeStorage(),
  configurable: true,
  writable: true,
});

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = [];
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.push(key);
    else if (v && typeof v === 'object') out.push(...collectKeys(v as Record<string, unknown>, key));
  }
  return out.sort();
}

describe('i18n.parity', () => {
  it('全部 7 语言与 zh 的 key 集合完全一致，且值非空（装饰占位除外）', () => {
    const zhKeys = collectKeys(zh);
    for (const [code, cat] of Object.entries(CATALOGS)) {
      expect(collectKeys(cat), code).toEqual(zhKeys);
      const empty = Object.entries(cat).filter(
        ([k, v]) => v === '' && !k.startsWith('mtitle.') && k !== 'month.weekdayPrefix',
      );
      expect(empty, `${code} 空文案`).toEqual([]);
    }
  });
  it('zh 没有空文案（除显式装饰占位）', () => {
    const empty = Object.entries(zh).filter(
      ([k, v]) => v === '' && !k.startsWith('mtitle.') && k !== 'month.weekdayPrefix',
    );
    expect(empty).toEqual([]);
  });
});

describe('t()', () => {
  afterEach(() => setLang('zh'));

  it('默认语言 zh，逐字返回中文文案', () => {
    expect(getLang()).toBe('zh');
    expect(t('day.timeline')).toBe('时间轴');
    expect(t('month.money')).toBe('碎银几两');
  });

  it('{n} 插值参数', () => {
    expect(t('chat.proposalTitle', { n: 3 })).toBe('变更提案 · 3 项');
    expect(t('login.tooMany', { n: 2 })).toBe('尝试次数过多，请 2 分钟后再试');
  });

  it('缺 key 返回 key 本身并 console.warn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(t('nope.missing.key')).toBe('nope.missing.key');
    expect(warn).toHaveBeenCalledWith('[i18n] missing key: nope.missing.key');
    warn.mockRestore();
  });

  it('setLang(en) 后同 key 返回英文', () => {
    setLang('en');
    expect(t('day.timeline')).toBe('Timeline');
    expect(t('status.offline')).toBe('Offline, retrying');
    expect(t('yearly.wishes')).toBe('Wishes');
  });
});

describe('setLang 持久化 + onLangChange', () => {
  afterEach(() => setLang('zh'));

  it('写入 localStorage sa.lang', () => {
    setLang('en');
    expect(localStorage.getItem('sa.lang')).toBe('en');
    expect(getLang()).toBe('en');
    setLang('zh');
    expect(localStorage.getItem('sa.lang')).toBe('zh');
  });

  it('onLangChange 回调收到新语言，取消订阅后不再触发', () => {
    const fn = vi.fn();
    const off = onLangChange(fn);
    setLang('en');
    expect(fn).toHaveBeenCalledWith('en');
    off();
    setLang('zh');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('setLang 同语言不重复触发', () => {
    const fn = vi.fn();
    const off = onLangChange(fn);
    setLang('zh');
    expect(fn).not.toHaveBeenCalled();
    off();
  });

  it('LANGS 注册表形状（code + label，7 语言自称）', () => {
    expect(LANGS.map((l) => l.code)).toEqual(['zh', 'zhtw', 'ja', 'ko', 'en', 'es', 'fr']);
    expect(LANGS.map((l) => l.label)).toEqual([
      '中文',
      '繁體中文',
      '日本語',
      '한국어',
      'English',
      'Español',
      'Français',
    ]);
  });
});

describe('日期本地化辅助', () => {
  it('WEEKDAYS / MONTHS 数组（7 语言，周日起始）', () => {
    expect(WEEKDAYS.zh).toEqual(['日', '一', '二', '三', '四', '五', '六']);
    expect(WEEKDAYS.en[0]).toBe('Sun');
    expect(MONTHS.zh[10]).toBe('11月');
    expect(MONTHS.en[0]).toBe('January');
    expect(wdAt(1, 'zh')).toBe('一');
    expect(wdAt(1, 'en')).toBe('Mon');
    expect(monthAt(12, 'zh')).toBe('12月');
    expect(monthAt(12, 'en')).toBe('December');
    // 新五语言
    expect(WEEKDAYS.ja).toEqual(['日', '月', '火', '水', '木', '金', '土']);
    expect(WEEKDAYS.ko).toEqual(['일', '월', '화', '수', '목', '금', '토']);
    expect(WEEKDAYS.es[2]).toBe('mar');
    expect(WEEKDAYS.fr[0]).toBe('dim');
    expect(WEEKDAYS.zhtw).toEqual(WEEKDAYS.zh);
    expect(MONTHS.ja[10]).toBe('11月');
    expect(MONTHS.ko[10]).toBe('11월');
    expect(MONTHS.es[0]).toBe('enero');
    expect(MONTHS.fr[1]).toBe('février');
    expect(MONTHS.zhtw).toEqual(MONTHS.zh);
    expect(wdAt(2, 'ja')).toBe('火');
    expect(monthAt(3, 'ko')).toBe('3월');
  });

  it('fmtDateLabel：en "11/10 Tue (tomorrow)" 风格；zh 中文风格', () => {
    // 2026-11-09 周一 → 11-10 周二
    expect(fmtDateLabel('2026-11-10', '2026-11-09', 'en')).toBe('11/10 Tue (tomorrow)');
    expect(fmtDateLabel('2026-11-09', '2026-11-09', 'en')).toBe('11/9 Mon (today)');
    expect(fmtDateLabel('2026-11-10', '2026-11-09', 'zh')).toBe('11月10日 周二（明天）');
    // today 为空 → 不带相对名
    expect(fmtDateLabel('2026-11-10', '', 'en')).toBe('11/10 Tue');
  });

  it('fmtDateLabel：新增五语言本地化风格', () => {
    // 2026-11-10 是周二
    expect(fmtDateLabel('2026-11-10', '2026-11-09', 'zhtw')).toBe('11月10日 週二（明天）');
    expect(fmtDateLabel('2026-11-10', '2026-11-09', 'ja')).toBe('11/10 火（明日）');
    expect(fmtDateLabel('2026-11-10', '2026-11-09', 'ko')).toBe('11/10 화 (내일)');
    expect(fmtDateLabel('2026-11-10', '2026-11-09', 'es')).toBe('10/11 mar (mañana)');
    expect(fmtDateLabel('2026-11-10', '2026-11-09', 'fr')).toBe('10/11 mar (demain)');
    // 无相对名
    expect(fmtDateLabel('2026-11-10', '', 'ja')).toBe('11/10 火');
    expect(fmtDateLabel('2026-11-10', '', 'fr')).toBe('10/11 mar');
    // 过去日
    expect(fmtDateLabel('2026-11-08', '2026-11-09', 'ko')).toBe('11/8 일 (어제)');
  });
});
