// @vitest-environment happy-dom
/**
 * 设置路由与语言切换动作（[i18n]）：
 * - parse/href 对 settings 互逆（补 router.test 的 RouteView 全表）；
 * - binding 事件委托 data-act="set-lang" → setLang 生效 + onLangChange 通知。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/sync.js', () => ({
  enqueue: vi.fn(),
  flush: vi.fn(async () => {}),
}));
vi.mock('../src/store.js', () => ({
  peek: () => undefined,
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
  patchLocal: vi.fn(),
  invalidate: vi.fn(),
  projects: vi.fn(async () => []),
}));
vi.mock('../src/router.js', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    go: vi.fn(),
    currentRoute: () => ({ view: 'settings' }),
  };
});
vi.mock('../src/api.js', () => ({
  post: vi.fn(async () => ({})),
  get: vi.fn(async () => ({})),
  ApiError: class ApiError extends Error {},
}));
vi.mock('../src/ui/toast.js', () => ({ toast: vi.fn() }));

import { href, parse } from '../src/router.js';
import { getLang, onLangChange, setLang, t } from '../src/i18n/index.js';
import { wire } from '../src/binding.js';

describe('router · settings 互逆', () => {
  it('parse(href({view:"settings"})) === {view:"settings"}', () => {
    const r = { view: 'settings' } as const;
    expect(href(r)).toBe('#/settings');
    expect(parse('#/settings')).toEqual(r);
    expect(parse(href(r))).toEqual(r);
  });
  it('settings 不接受日期段（与 activity/calendar 同族）', () => {
    expect(parse('#/settings/2026-11-09')).toEqual({ view: 'settings' });
  });
});

describe('data-act="set-lang" → setLang', () => {
  afterEach(() => setLang('zh'));

  it('点击语言按钮切换语言、t() 立即生效、订阅者收到通知', () => {
    const html = `
      <div class="settings-opts">
        <button type="button" data-act="set-lang" data-lang="en">English</button>
      </div>`;
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const root = document.getElementById('root')!;
    wire(root);
    const fn = vi.fn();
    const off = onLangChange(fn);
    expect(getLang()).toBe('zh');
    root.querySelector<HTMLElement>('[data-act="set-lang"]')!.click();
    expect(getLang()).toBe('en');
    expect(fn).toHaveBeenCalledWith('en');
    expect(t('day.timeline')).toBe('Timeline');
    off();
  });

  it('二期新语言码（ja/zhtw/ko/es/fr）同样生效；未注册码忽略', () => {
    document.body.innerHTML =
      '<div id="root">' +
      '<button data-act="set-lang" data-lang="ja">日本語</button>' +
      '<button data-act="set-lang" data-lang="de">Deutsch</button>' +
      '</div>';
    const root = document.getElementById('root')!;
    wire(root);
    root.querySelector<HTMLElement>('[data-lang="ja"]')!.click();
    expect(getLang()).toBe('ja'); // 回归：一期硬编码 zh|en 白名单曾吞掉新语言
    expect(t('day.timeline')).toBe('タイムライン');
    root.querySelector<HTMLElement>('[data-lang="de"]')!.click();
    expect(getLang()).toBe('ja'); // 未注册语言不改变状态
  });
});
