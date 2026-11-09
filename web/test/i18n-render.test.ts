// @vitest-environment happy-dom
/**
 * 英文渲染冒烟（[i18n]）：setLang('en') 后
 * - 桌面日视图 render 含 'Timeline'，不含任何 CJK 字符（mock 数据无中文）；
 * - 设置页 render 含 'Settings' / 'Language'，不含 CJK；
 * - 外壳导航 TITLES/MOBILE_TITLES 走 t()。
 * mock store 模式抄 calendar-mobile.test.ts。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/store.js', () => ({
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
  nowHour: () => 10,
  day: async () => ({
    date: '2026-11-09',
    slots: { '9': 'Standup', '14': 'Review PR' },
    grid: '',
    summary: '',
    mood: 1,
    weather: 0,
  }),
  days: async () =>
    Array.from({ length: 7 }, (_, i) => ({
      date: `2026-11-0${i + 8}`,
      slots: i === 1 ? ([[9, 'x']] as [number, string][]) : [],
      grid: '',
      summary: '',
      mood: null,
      weather: null,
    })),
  month: async () => {
    throw new Error('not needed');
  },
  marks: async () => new Set<string>(),
  peek: () => undefined,
  projects: async () => [],
}));
vi.mock('../src/router.js', () => ({
  go: vi.fn(),
  currentRoute: () => ({ view: 'day', date: '2026-11-09' }),
  href: (r: { view: string; date?: string }) => `#/${r.view}${r.date ? '/' + r.date : ''}`,
}));

import { setLang, LANGS } from '../src/i18n/index.js';
import { render as renderDay } from '../src/views/day.js';
import { render as renderSettings } from '../src/views/settings.js';

const CJK = /[\u4e00-\u9fff]/;

afterEach(() => setLang('zh'));

describe('英文渲染冒烟', () => {
  it('setLang("en") → 日视图含 Timeline，无中文 UI 词', async () => {
    setLang('en');
    const html = await renderDay({ view: 'day', date: '2026-11-09' });
    expect(html).toContain('Timeline');
    expect(html).toContain('Grid Notes');
    expect(html).toContain("Today's Summary");
    expect(html).not.toMatch(CJK);
  });

  it('setLang("en") → 设置页含 Settings/Language，无中文 UI 词', async () => {
    setLang('en');
    const html = await renderSettings({ view: 'settings' });
    expect(html).toContain('Settings');
    expect(html).toContain('Language');
    expect(html).toContain('data-act="set-lang"');
    // LANGS label 是语言自称（中文/繁體中文/日本語/한국어/…），属数据不属 UI 文案 → 排除后再断言
    // （按 label 长度降序剥离：'中文' 是 '繁體中文' 的子串）
    let stripped = html;
    for (const { label } of [...LANGS].sort((a, b) => b.label.length - a.label.length))
      stripped = stripped.split(label).join('');
    expect(stripped).not.toMatch(CJK);
  });

  it('setLang("en") → 语言选项含 zh/en，当前语言高亮', async () => {
    setLang('en');
    const html = await renderSettings({ view: 'settings' });
    expect(html).toContain('data-lang="zh"');
    expect(html).toContain('data-lang="en"');
    expect(html).toMatch(/data-lang="en"[^>]*aria-checked="true"/);
  });

  it('默认 zh → 日/设置文案逐字不变（零视觉变化基线）', async () => {
    const day = await renderDay({ view: 'day', date: '2026-11-09' });
    expect(day).toContain('时间轴');
    expect(day).toContain('方格区');
    expect(day).toContain('今日小结');
    expect(day).toContain('本周');
    const st = await renderSettings({ view: 'settings' });
    expect(st).toContain('设置');
    expect(st).toContain('语言');
  });
});
