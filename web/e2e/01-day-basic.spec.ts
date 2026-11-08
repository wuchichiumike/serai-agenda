/**
 * docs/10 §Phase 3.2 场景 1/5：登录→日计划第 9 行输入→刷新仍在；离线输入与恢复自动保存。
 */

import { expect, test } from '@playwright/test';
import { login, slotInput, TODAY, waitStatus } from './fixtures.js';

test('登录 → 日计划第 9 行输入 → 刷新仍在（docs/10 §3.2-1）', async ({ page }) => {
  await login(page);
  const input = slotInput(page, TODAY, 9);
  await input.click();
  await input.fill('验收组会：t7 E2E');
  await waitStatus(page, '已保存');
  await page.reload();
  await expect(page.locator('input[data-bind^="slot:"]').first()).toBeVisible();
  await expect(slotInput(page, TODAY, 9)).toHaveValue('验收组会：t7 E2E');
});

test('离线输入显示「离线」，恢复网络后自动保存（docs/10 §3.2-5）', async ({ page }) => {
  await login(page);
  // 先确保 SSE/首屏就绪
  await waitStatus(page, '已保存');
  await page.context().setOffline(true);
  const input = slotInput(page, TODAY, 14);
  await input.click();
  await input.fill('断网写的格子');
  await expect(page.locator('#saveStatus')).toContainText('离线', { timeout: 10_000 });
  await page.context().setOffline(false);
  await waitStatus(page, '已保存');
  await page.reload();
  await expect(slotInput(page, TODAY, 14)).toHaveValue('断网写的格子');
});
