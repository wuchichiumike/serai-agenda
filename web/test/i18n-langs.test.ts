// @vitest-environment happy-dom
/**
 * 新增五语言渲染冒烟（[i18n 二期]）：setLang 后
 * - 桌面日视图含该语言「时间轴」对应词（day.timeline）；
 * - 设置页显示语言自称 label（繁體中文/日本語/한국어/Español/Français）；
 * - 非 CJK 语言（es/fr）日视图无中文 UI 词。
 * mock store 模式抄 i18n-render.test.ts。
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

import { setLang, t, LANGS, type Lang } from '../src/i18n/index.js';
import { render as renderDay } from '../src/views/day.js';
import { render as renderSettings } from '../src/views/settings.js';

const CJK = /[一-鿿]/;

const CASES: { code: Lang; timeline: string; label: string }[] = [
  { code: 'zhtw', timeline: '時間軸', label: '繁體中文' },
  { code: 'ja', timeline: 'タイムライン', label: '日本語' },
  { code: 'ko', timeline: '타임라인', label: '한국어' },
  { code: 'es', timeline: 'Cronograma', label: 'Español' },
  { code: 'fr', timeline: 'Chronologie', label: 'Français' },
];

afterEach(() => setLang('zh'));

describe('新增五语言渲染冒烟', () => {
  for (const c of CASES) {
    it(`setLang("${c.code}") → 日视图含「${c.timeline}」，设置页含自称「${c.label}」`, async () => {
      setLang(c.code);
      expect(t('day.timeline')).toBe(c.timeline);
      const day = await renderDay({ view: 'day', date: '2026-11-09' });
      expect(day).toContain(c.timeline);
      const st = await renderSettings({ view: 'settings' });
      expect(st).toContain(`>${c.label}</button>`);
      expect(st).toContain('data-act="set-lang"');
      // 7 语言选项全部列出
      expect(st.match(/data-lang="/g)).toHaveLength(7);
      if (c.code === 'es' || c.code === 'fr') {
        // 拉丁语系：排除语言自称后日视图不应残留中文 UI 词
        let stripped = day;
        for (const { label } of LANGS) stripped = stripped.split(label).join('');
        expect(stripped).not.toMatch(CJK);
      }
    });
  }

  it('zhtw/ja/ko：日视图清扫后的标签显示本地词（日期/日付/날짜），无英文残留', async () => {
    for (const code of ['zhtw', 'ja', 'ko'] as Lang[]) {
      setLang(code);
      const day = await renderDay({ view: 'day', date: '2026-11-09' });
      expect(day).not.toContain('>DATE<');
      expect(day).toContain(t('day.dateLabel'));
    }
  });
});
