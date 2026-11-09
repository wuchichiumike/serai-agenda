/**
 * docs/10 §Phase 3.2 场景 3/4：项目新建/删除/toast 撤销恢复；
 * 年度页城市计数 = 已勾选、去重后的城市数（review 页「走过城市」计数器）。
 */

import { expect, test } from '@playwright/test';
import { login, waitStatus } from './fixtures.js';

test('新建项目 → 删除 → toast 撤销 → 项目恢复（docs/10 §3.2-3）', async ({ page }) => {
  await page.on('dialog', (d) => void d.accept()); // del-project 走 confirm()
  await login(page);
  await page.goto('/#/project');
  await expect(page.locator('[data-act="new-project"]')).toBeVisible({ timeout: 10_000 });
  // [Project-redesign p1] 新建 2 步：＋新建 → 抽屉填标题 → 保存进详情
  await page.click('[data-act="new-project"]');
  const drawer = page.locator('#newTitle');
  await expect(drawer).toBeVisible({ timeout: 10_000 });
  await drawer.fill('E2E 验收项目');
  await page.click('[data-act="save-new-project"]');
  // 新建后进入项目详情，标题输入
  const title = page.locator('input.title-input');
  await expect(title).toBeVisible({ timeout: 10_000 });
  await expect(title).toHaveValue('E2E 验收项目');
  await title.click();
  await title.fill('E2E 验收项目');
  await waitStatus(page, '已保存');
  const pid = page.url().split('/project/')[1];
  expect(pid).toBeTruthy();

  // 删除：详情页 ⋯ 菜单里的「删除项目」
  await page.click('[data-act="pd-menu"]');
  await page.click('[data-act="del-project"]');
  const toast = page.locator('#toast');
  await expect(toast).toContainText('已删除项目', { timeout: 10_000 });
  // toast 里的撤销按钮
  await toast.getByRole('button', { name: '撤销' }).click();
  await waitStatus(page, '已保存');

  // 恢复：项目列表重新出现该项目，标题无损
  await page.goto('/#/project/' + pid);
  await expect(page.locator('input.title-input')).toHaveValue('E2E 验收项目', {
    timeout: 10_000,
  });
});

test('年度页城市计数 = 已勾选去重数（docs/10 §3.2-4）', async ({ page }) => {
  await login(page);
  await page.goto('/#/yearly/2026');
  const travel = page.locator('.sheet', { hasText: '旅行清单' });
  await expect(travel).toBeVisible();

  // 三条旅行行：大阪(勾选) / 大阪(勾选，重复) / 京都(不勾选)
  const rows = travel.locator('.todo.travel');
  const seed = [
    { city: ' 大阪 ', done: true },
    { city: '大阪', done: true },
    { city: '京都', done: false },
  ];
  for (let i = 0; i < seed.length; i++) {
    const row = rows.nth(i);
    await row.locator('input.city').fill(seed[i]!.city); // 占位行首次输入 → list.add
    await waitStatus(page, '已保存');
    const cb = row.locator('input[type=checkbox]');
    if (seed[i]!.done) {
      await cb.check();
      await waitStatus(page, '已保存');
    }
  }

  // review 页统计
  await page.goto('/#/review/2026');
  const counter = page.locator('.counter', { hasText: '走过城市' });
  await expect(counter.locator('.num')).toHaveText('1', { timeout: 10_000 });
  // tooltip 里的去重城市列表只含大阪
  await expect(counter).toHaveAttribute('title', '大阪');
});
