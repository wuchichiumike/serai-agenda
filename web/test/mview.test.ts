// @vitest-environment happy-dom
/**
 * [Mobile-title] 移动端外壳视图标记：renderRoute 经 mobile.applyMViewAttr 写
 * body[data-mview=<view>]（桌面移除）。styles.css 移动段据此把
 * calendar/activity/project/settings 四页顶栏标题置中，其余视图维持现状。
 */

import { describe, expect, it } from 'vitest';
import { applyMViewAttr } from '../src/ui/mobile.js';

describe('body[data-mview]（renderRoute 写入的视图标记）', () => {
  it('移动端：每个视图都写 data-mview=<view>', () => {
    for (const view of [
      'day',
      'month',
      'yearly',
      'cards',
      'review',
      'calendar',
      'activity',
      'project',
      'settings',
    ] as const) {
      applyMViewAttr(view, true);
      expect(document.body.dataset.mview).toBe(view);
    }
  });

  it('桌面：移除 data-mview（桌面零变化）', () => {
    applyMViewAttr('calendar', true);
    expect(document.body.dataset.mview).toBe('calendar');
    applyMViewAttr('calendar', false);
    expect('mview' in document.body.dataset).toBe(false);
  });
});
