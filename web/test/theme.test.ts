// @vitest-environment happy-dom
/**
 * [Theme-port] 霜蓝瓷/夜墨双主题移植（自沙箱 theme.test.ts 适配）：
 * - theme.ts 读写：默认米纸 a、非法值回退、localStorage 'sa.theme' 持久化、
 *   <html data-theme> 与 theme-color meta 联动、onThemeChange 通知；
 * - 设置页渲染「外观主题」单选组（role=radio + aria-checked + 当前项 .on，
 *   七目录 theme.paper/frost/night key 齐全），且不含预览卡结构
 *   （.theme-card/.mini-day 为沙箱夜班功能，本移植排除）；
 * - binding 事件委托 data-act="set-theme" → setTheme 生效（未注册码忽略）。
 * mock 模式抄 settings.test.ts / i18n-render.test.ts。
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

/* 本环境 happy-dom 的 localStorage 是无方法坏对象（惯例同 chat-history.test.ts）：
   注入内存实现后再动态加载被测模块（theme.ts 模块加载时 readTheme 要读它）。 */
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

const { getTheme, initTheme, isTheme, onThemeChange, setTheme, THEMES, THEME_COLORS } =
  await import('../src/theme.js');
const { CATALOGS, LANGS } = await import('../src/i18n/index.js');
const { render: renderSettings, renderMobile: renderSettingsMobile } =
  await import('../src/views/settings.js');
const { wire } = await import('../src/binding.js');

afterEach(() => {
  setTheme('a');
  localStorage.clear();
});

describe('theme.ts · 读写与 DOM 联动', () => {
  it('默认主题 a（米纸）；initTheme 写 html[data-theme] 与 theme-color meta', () => {
    document.documentElement.removeAttribute('data-theme');
    document.head.innerHTML = '<meta name="theme-color" content="#f7f3ea" />';
    initTheme();
    expect(getTheme()).toBe('a');
    expect(document.documentElement.getAttribute('data-theme')).toBe('a');
    expect(
      document.querySelector('meta[name="theme-color"]')!.getAttribute('content'),
    ).toBe('#f7f3ea');
  });

  it('setTheme 持久化 sa.theme + 更新 meta；onThemeChange 收到通知', () => {
    document.head.innerHTML = '<meta name="theme-color" content="#f7f3ea" />';
    const fn = vi.fn();
    const off = onThemeChange(fn);
    setTheme('c');
    expect(getTheme()).toBe('c');
    expect(localStorage.getItem('sa.theme')).toBe('c');
    expect(document.documentElement.getAttribute('data-theme')).toBe('c');
    expect(
      document.querySelector('meta[name="theme-color"]')!.getAttribute('content'),
    ).toBe(THEME_COLORS.c);
    expect(fn).toHaveBeenCalledWith('c');
    off();
    setTheme('b');
    expect(fn).toHaveBeenCalledTimes(1); // 取消订阅后不再通知
    expect(THEME_COLORS.b).toBe('#eef2f6');
  });

  it('同值 setTheme 不重复通知；isTheme 校验注册码', () => {
    const fn = vi.fn();
    const off = onThemeChange(fn);
    setTheme('a'); // 当前就是 a
    expect(fn).not.toHaveBeenCalled();
    off();
    expect(isTheme('b')).toBe(true);
    for (const code of ['d', 'e', 'f', 'g', 'h']) expect(isTheme(code)).toBe(true);
    expect(isTheme('z')).toBe(false);
  });

  it('持久化恢复：新模块加载读 sa.theme，合法值生效，非法值回退 a', async () => {
    localStorage.setItem('sa.theme', 'b');
    vi.resetModules();
    const fresh = await import('../src/theme.js');
    expect(fresh.getTheme()).toBe('b'); // 合法持久化值启动生效
    localStorage.setItem('sa.theme', 'zzz');
    vi.resetModules();
    const fresh2 = await import('../src/theme.js');
    expect(fresh2.getTheme()).toBe('a'); // 非法值回退米纸
  });

  it('THEMES 八主题顺序与 label key', () => {
    expect(THEMES.map((t) => t.code)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    expect(THEMES.map((t) => t.labelKey)).toEqual([
      'theme.paper',
      'theme.frost',
      'theme.night',
      'theme.oatlinen',
      'theme.watercolor',
      'theme.bamboo',
      'theme.sakura',
      'theme.tweed',
    ]);
  });

  it('THEME_COLORS 与 THEMES 一一对应（d–h 取各主题 --paper）；新主题可持久化', () => {
    expect(Object.keys(THEME_COLORS).sort()).toEqual(THEMES.map((t) => t.code).sort());
    expect(THEME_COLORS.d).toBe('#f1ece2');
    expect(THEME_COLORS.e).toBe('#e9f0ee');
    expect(THEME_COLORS.f).toBe('#f1f2e3');
    expect(THEME_COLORS.g).toBe('#f9eef0');
    expect(THEME_COLORS.h).toBe('#12171f');
    document.head.innerHTML = '<meta name="theme-color" content="#f7f3ea" />';
    setTheme('g');
    expect(getTheme()).toBe('g');
    expect(localStorage.getItem('sa.theme')).toBe('g');
    expect(document.documentElement.getAttribute('data-theme')).toBe('g');
    expect(
      document.querySelector('meta[name="theme-color"]')!.getAttribute('content'),
    ).toBe(THEME_COLORS.g);
  });
});

describe('设置页渲染「外观主题」单选组', () => {
  it('八 radio、当前主题 .on + aria-checked，label 走 i18n', async () => {
    setTheme('b');
    const html = await renderSettings({ view: 'settings' });
    expect(html).toContain('data-act="set-theme"');
    expect(html).toContain('role="radio"');
    expect(html.match(/data-act="set-theme"/g)).toHaveLength(8);
    for (const code of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      expect(html).toContain(`theme-${code}`);
    }
    expect(html).toContain('theme-b on');
    expect(html).toContain('米纸');
    expect(html).toContain('霜蓝瓷');
    expect(html).toContain('夜墨');
    expect(html).toContain('燕麦亚麻');
    expect(html).toContain('雾青水彩');
    expect(html).toContain('竹青条纹');
    expect(html).toContain('樱雾花笺');
    expect(html).toContain('墨靛呢格');
  });

  it('移动版同款结构（renderMobile 与 render 一致），且无预览卡', async () => {
    const html = await renderSettingsMobile({ view: 'settings' });
    expect(html).toContain('data-act="set-theme"');
    expect(html.match(/data-act="set-theme"/g)).toHaveLength(8);
    for (const h of [await renderSettings({ view: 'settings' }), html]) {
      expect(h).not.toContain('theme-card'); // 预览卡为沙箱夜班功能，移植排除
      expect(h).not.toContain('mini-day');
    }
  });

  it('七目录 theme.a–h + settings.theme/themeHint key 全齐', () => {
    const keys = [
      'settings.theme',
      'settings.themeHint',
      'theme.paper',
      'theme.frost',
      'theme.night',
      'theme.oatlinen',
      'theme.watercolor',
      'theme.bamboo',
      'theme.sakura',
      'theme.tweed',
    ] as const;
    for (const l of LANGS) {
      for (const k of keys) {
        const v = (CATALOGS[l.code] as Record<string, string | undefined>)[k];
        expect(v, `${l.code}.${k}`).toBeTruthy();
      }
    }
  });
});

describe('data-act="set-theme" 事件委托', () => {
  it('点击主题按钮 → data-theme/localStorage 持久化 + 订阅通知；未注册码忽略', () => {
    document.head.innerHTML = '<meta name="theme-color" content="#f7f3ea" />';
    document.body.innerHTML =
      '<div id="root">' +
      '<button type="button" data-act="set-theme" data-theme-code="c">夜墨</button>' +
      '<button type="button" data-act="set-theme" data-theme-code="x">坏值</button>' +
      '</div>';
    const root = document.getElementById('root')!;
    wire(root);
    const fn = vi.fn();
    const off = onThemeChange(fn);
    root.querySelector<HTMLElement>('[data-theme-code="c"]')!.click();
    expect(getTheme()).toBe('c');
    expect(localStorage.getItem('sa.theme')).toBe('c');
    expect(document.documentElement.getAttribute('data-theme')).toBe('c');
    expect(fn).toHaveBeenCalledWith('c');
    root.querySelector<HTMLElement>('[data-theme-code="x"]')!.click();
    expect(getTheme()).toBe('c'); // 未注册主题码不改状态
    off();
  });
});
