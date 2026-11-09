// @vitest-environment happy-dom
/**
 * [UI-tweak] 「难忘的瞬间」添加按钮：桌面 render 与移动 renderMobile 的
 * moments textarea 区都渲染 data-act="add-moment" 按钮（.add-row 样式复用）。
 * mock store 模式抄 i18n-render.test.ts。
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/store.js', () => ({
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
  year: async () => ({
    year: 2026,
    planRate: 0,
    notes: '',
    sentence: '',
    moments: '· 看完一场好电影',
    momentsRate: 0,
    wish: [],
    travel: [],
    shopping: [],
    readings: [],
    movies: [],
    stats: { books: 0, cities: 0, movies: 0, cityList: [] },
  }),
}));

import { render as renderDesktop, renderMobile } from '../src/views/review.js';

const route = { view: 'review' as const, date: '2026' };

describe('[UI-tweak] review 添加瞬间按钮', () => {
  it('桌面 render：moments 区含 add-moment 按钮（.add-row，zh 文案「＋ 添加」）', async () => {
    const html = await renderDesktop(route);
    expect(html).toContain('data-act="add-moment"');
    expect(html).toContain('class="add-row"');
    expect(html).toContain('＋ 添加');
    // 按钮位于 moments textarea 同一 sheet 内
    const sheet = html.split('<div class="sheet">').find((s) => s.includes('data-bind="year:2026:moments"'));
    expect(sheet).toContain('data-act="add-moment"');
  });

  it('移动 renderMobile：moments 区含 add-moment 按钮', async () => {
    const html = await renderMobile(route);
    expect(html).toContain('data-act="add-moment"');
    expect(html).toContain('class="add-row"');
    expect(html).toContain('＋ 添加');
  });
});
