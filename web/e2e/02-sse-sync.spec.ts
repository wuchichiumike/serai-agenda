/**
 * docs/10 §Phase 3.2 场景 2：tab A 编辑，tab B 2 秒内更新。
 * 反轮询证明：B 首屏加载后空闲 3 秒内 /api/days 请求零增长（store 无轮询定时器），
 * 更新只由 SSE change 事件驱动（EventSource 长连接在 page.on 中可见）。
 */

import { expect, test, type Page } from '@playwright/test';
import { login, slotInput, TODAY, waitStatus } from './fixtures.js';

function dayRequestCounter(page: Page): { count(): void } & { n: number } {
  const c = { n: 0 };
  page.on('request', (r) => {
    if (/\/api\/days/.test(r.url())) c.n += 1;
  });
  return c;
}

test('tab A 编辑 → tab B 2 秒内看到更新（真实 SSE，无轮询）', async ({ context, page }) => {
  await login(page); // page = tab A
  const b = await context.newPage(); // tab B（共享 cookie 会话）
  await b.goto('/#/day/' + TODAY);
  await expect(slotInput(b, TODAY, 11)).toBeVisible();

  // 空闲 3 秒：B 不得出现新的 /api/days 轮询请求
  const bReqs = dayRequestCounter(b);
  const idleStart = bReqs.n;
  await b.waitForTimeout(3000);
  expect(bReqs.n).toBe(idleStart); // 零增长 ⇒ 无轮询

  // A 编辑 11 点格
  const aInput = slotInput(page, TODAY, 11);
  await aInput.click();
  await aInput.fill('双标签同步测试');
  await waitStatus(page, '已保存');

  // B 2 秒内更新
  await expect
    .poll(
      async () => {
        const v = await slotInput(b, TODAY, 11).inputValue().catch(() => '');
        return v;
      },
      { timeout: 2000, message: 'tab B 未在 2 秒内通过 SSE 更新' },
    )
    .toBe('双标签同步测试');
  // 更新由 1 次 SSE 触发的 scope 重取完成（≤2 次请求，非周期性）
  expect(bReqs.n - idleStart).toBeLessThanOrEqual(2);
  await b.close();
});
