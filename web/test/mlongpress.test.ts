// @vitest-environment happy-dom
/**
 * [Project-v2 p4] 移动端长按清单行进多选：修复钉死测试。
 * 根因：真机手指静置必然产生 1~2px 微抖 touchmove，旧版「任何 touchmove
 * 立即取消计时器」导致 500ms 长按计时器被吞、多选永不激活。
 * 修复：以按下点为锚，位移 ≤10px 的微抖不取消；纵向大幅滑动仍即时取消。
 *
 * 事件用 Event + touches/changedTouches 注入（happy-dom 无 TouchEvent 构造器）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/store.js', () => ({
  me: () => ({ today: '2026-11-09', tz: 'Asia/Shanghai' }),
}));
vi.mock('../src/router.js', () => ({
  go: vi.fn(),
  currentRoute: () => ({ view: 'project', id: 'p1' }),
}));

import { mobileUi, wireMobileView } from '../src/ui/mobile.js';

const ROW = `<div class="pd-rowwrap" data-row="0-1">
  <div class="bullet" data-g="0" data-i="1">
    <button class="pt-dot" data-act="toggle"></button>
    <input value="写引言">
  </div>
</div>`;

function touch(type: string, el: Element, x = 100, y = 100): void {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    touches: { clientX: number; clientY: number }[];
    changedTouches: { clientX: number; clientY: number }[];
  };
  ev.touches = [{ clientX: x, clientY: y }];
  ev.changedTouches = [{ clientX: x, clientY: y }];
  el.dispatchEvent(ev);
}

let rerender: ReturnType<typeof vi.fn>;
let input: HTMLInputElement;

beforeEach(() => {
  vi.useFakeTimers();
  mobileUi.multi.on = false;
  mobileUi.multi.sel.clear();
  document.body.innerHTML = `<div id="view">${ROW}</div>`;
  const root = document.getElementById('view')!;
  rerender = vi.fn();
  wireMobileView(root, rerender);
  input = root.querySelector('input')!;
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('长按 500ms → 多选态', () => {
  it('静止长按（无任何 touchmove）：500ms 后 multi 态激活、该行预选中', () => {
    touch('touchstart', input);
    expect(mobileUi.multi.on).toBe(false);
    vi.advanceTimersByTime(500);
    expect(mobileUi.multi.on).toBe(true);
    expect([...mobileUi.multi.sel]).toEqual(['0:1']);
    expect(rerender).toHaveBeenCalled();
    touch('touchend', input);
  });

  it('根因钉死：静置微抖（2px touchmove）不吞长按计时器', () => {
    touch('touchstart', input, 100, 100);
    touch('touchmove', input, 102, 101); // 真机手指静置抖动
    touch('touchmove', input, 101, 103);
    vi.advanceTimersByTime(500);
    expect(mobileUi.multi.on).toBe(true); // 旧实现：false（bug 复现点）
    expect([...mobileUi.multi.sel]).toEqual(['0:1']);
    touch('touchend', input);
  });

  it('纵向大幅滑动（翻页意图）即时取消长按', () => {
    touch('touchstart', input, 100, 100);
    touch('touchmove', input, 100, 140);
    vi.advanceTimersByTime(500);
    expect(mobileUi.multi.on).toBe(false);
    touch('touchend', input);
  });

  it('抬手后的那一次 click 被吞（不长按变勾选）；350ms 后点行切换选中', () => {
    touch('touchstart', input);
    vi.advanceTimersByTime(500); // 长按激活，sel = {0:1}
    touch('touchend', input);
    input.click(); // 浏览器补发的 click：吞掉，不取消选中
    expect([...mobileUi.multi.sel]).toEqual(['0:1']);
    vi.advanceTimersByTime(400); // mlpFired 复位
    input.click(); // 多选态下正常点行 = 取消选中
    expect(mobileUi.multi.sel.size).toBe(0);
  });

  it('未达 500ms 抬手：不进多选', () => {
    touch('touchstart', input);
    vi.advanceTimersByTime(300);
    touch('touchend', input);
    vi.advanceTimersByTime(500);
    expect(mobileUi.multi.on).toBe(false);
  });
});
