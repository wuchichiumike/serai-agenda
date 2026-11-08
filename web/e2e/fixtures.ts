/**
 * E2E 公共：登录 + 定位器。
 * 凭据从 playwright.config.ts 写入的 tmpdir 0600 文件读取
 * （worker 独立进程，process.env 修改不回传，不能依赖 config 里的 env 赋值）。
 */

import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

const cred = JSON.parse(
  readFileSync(path.join(os.tmpdir(), 'serai-e2e-cred-18099.json'), 'utf8'),
) as { username: string; password: string };

export async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.fill('#loginUser', cred.username);
  await page.fill('#loginPass', cred.password);
  await page.click('#loginForm button[type=submit]');
  // 进入日视图（slot 输入存在）
  await expect(page.locator('input[data-bind^="slot:"]').first()).toBeVisible({
    timeout: 10_000,
  });
}

/** 日视图指定小时的输入框 */
export function slotInput(page: Page, date: string, hour: number) {
  return page.locator(`input[data-bind="slot:${date}:${hour}"]`);
}

/** 等保存状态到目标文案 */
export async function waitStatus(page: Page, text: string): Promise<void> {
  await expect(page.locator('#saveStatus')).toContainText(text, { timeout: 15_000 });
}

export const TODAY = '2026-11-09';
