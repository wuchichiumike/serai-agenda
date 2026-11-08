/**
 * docs/10 §Phase 3.3 周日起始：2026-11 月格第一格 11/1（周日）；
 * 年历 2026-02 前导空格 0（2026-02-01 是周日）。
 */

import { expect, test } from '@playwright/test';
import { login } from './fixtures.js';

test('月格 2026-11：表头星期日起、第一格 11/1（docs/10 §3.3）', async ({ page }) => {
  await login(page);
  await page.goto('/#/month/2026-11');
  const grid = page.locator('.month-grid');
  await expect(grid).toBeVisible();
  // 表头 7 格从「星期日」开始
  const wds = grid.locator('.wd');
  await expect(wds.nth(0)).toHaveText('星期日');
  await expect(wds.nth(1)).toHaveText('星期一');
  // 第一格 = 2026-11-01（周日），日期号 1
  const first = grid.locator('.mcell').first();
  await expect(first).toHaveAttribute('data-date', '2026-11-01');
  await expect(first.locator('.dnum')).toHaveText('1');
  // 42 格网格
  await expect(grid.locator('.mcell')).toHaveCount(42);
});

test('年历 2026：2 月前导空格 0（2026-02-01 周日）（docs/10 §3.3）', async ({ page }) => {
  await login(page);
  await page.goto('/#/calendar');
  const feb = page.locator('.year-block', { hasText: '2026' }).locator('.mini').nth(1);
  await expect(feb.locator('.mini-t')).toContainText('2月');
  const cells = feb.locator('.mini-g > span');
  // 前 7 个是表头 .w；第 8 个必须是 1 号（无空 span 前导）
  await expect(cells.nth(7)).toHaveClass(/d/);
  await expect(cells.nth(7)).toHaveText('1');
  // 1 号落在星期日列（列索引 0）
  const blanks = await cells
    .evaluateAll((spans) => spans.filter((s) => s.className === '' && s.textContent === '').length);
  expect(blanks).toBe(0);
});
