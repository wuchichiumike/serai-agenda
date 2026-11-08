/**
 * 视觉 QA（qa t7 工具）：prototype（file://，只读）与 web app（登录后各视图）
 * 各截 7 张同尺寸图，输出到 OUT 目录供逐视图对比。
 * 用法：BASE=http://127.0.0.1:PORT USER_NAME=.. PASS=.. OUT=/tmp/vis node web/scripts/visual-qa.mjs
 */

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env['BASE'] ?? 'http://127.0.0.1:18099';
const OUT = process.env['OUT'] ?? '/tmp/vis';
mkdirSync(OUT, { recursive: true });

const VIEWS = ['day', 'month', 'project', 'yearly', 'cards', 'review', 'calendar'];

const browser = await chromium.launch();

// —— prototype ——
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`file://${path.join(REPO, 'prototype', 'index.html')}`);
  await page.waitForSelector('#navList button');
  for (const v of VIEWS) {
    await page.click(`#navList button[data-view="${v}"]`);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(OUT, `proto-${v}.png`), fullPage: false });
  }
  await page.close();
}

// —— web app ——
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/');
  await page.fill('#loginUser', process.env['USER_NAME'] ?? 'qa_vis');
  await page.fill('#loginPass', process.env['PASS'] ?? '');
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('input[data-bind^="slot:"]', { timeout: 10_000 });
  for (const v of VIEWS) {
    await page.goto(`${BASE}/#/${v}`);
    await page.waitForTimeout(600); // scope fetch + render
    await page.screenshot({ path: path.join(OUT, `web-${v}.png`), fullPage: false });
  }
  await ctx.close();
}

await browser.close();
console.log('screenshots in', OUT);
