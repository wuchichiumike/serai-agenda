#!/usr/bin/env node
/**
 * 品牌 logo + 移动日期/月份选择器 验收截图（基建复用 screenshots-mobile.mjs）：
 * - 桌面 1440×900：login.png（卡片上方 logo）、day.png（新 .brand）→ web/screenshots/
 * - 移动 390×844：day-picker-open.png、month-picker-open.png、more-sheet.png → web/screenshots/mobile/
 * 凭据只从 .env 读取，绝不打印。
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsDesktop = path.join(repo, 'web', 'screenshots');
const shotsMobile = path.join(repo, 'web', 'screenshots', 'mobile');
const base = 'http://127.0.0.1:8099';
const dataDir = path.join(repo, 'web', 'e2e', '.tmp-shots-brand-db');

function readEnv(file) {
  const out = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const i = s.indexOf('=');
    if (i < 1) continue;
    let v = s.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
      v = v.slice(1, -1);
    out[s.slice(0, i).trim()] = v;
  }
  return out;
}

rmSync(dataDir, { recursive: true, force: true });
mkdirSync(shotsDesktop, { recursive: true });
mkdirSync(shotsMobile, { recursive: true });

const server = spawn(process.execPath, ['--env-file=.env', 'server/dist/main.js'], {
  cwd: repo,
  env: {
    ...process.env,
    DATA_DIR: dataDir,
    PORT: '8099',
    COOKIE_SECURE: '0',
    LOG_LEVEL: 'warn',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.resume();
server.stderr.resume();

async function waitHealth(ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return;
    } catch {
      /* 未就绪 */
    }
    if (Date.now() - t0 > ms) throw new Error('server 未在 20s 内就绪');
    await new Promise((r) => setTimeout(r, 250));
  }
}

const env = readEnv(path.join(repo, '.env'));
const browser = await chromium.launch();

async function loginPage(page) {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#loginForm');
  await page.fill('#loginUser', env.USERNAME);
  await page.fill('#loginPass', env.PASSWORD);
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#view .day-head', { timeout: 15000 });
}

try {
  await waitHealth();

  /* —— 桌面 1440×900：login + day（新 brand） —— */
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  desk.on('pageerror', (e) => console.error('PAGEERROR', String(e)));
  await desk.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await desk.waitForSelector('#loginForm');
  await desk.waitForSelector('.login-logo');
  await desk.screenshot({ path: path.join(shotsDesktop, 'login.png') });
  console.log('shot login (desktop)');

  await loginPage(desk);
  await desk.waitForSelector('.brand-logo');
  await desk.screenshot({ path: path.join(shotsDesktop, 'day.png') });
  console.log('shot day (desktop)');
  await desk.close();

  /* —— 移动 390×844：day picker / month picker / more sheet —— */
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('PAGEERROR', String(e)));
  await loginPage(page);

  const seed = spawn(process.execPath, ['web/e2e/seed.mjs', base], {
    cwd: repo,
    stdio: 'inherit',
  });
  const code = await new Promise((r) => seed.on('exit', r));
  if (code !== 0) throw new Error(`seed 失败 exit ${code}`);

  const go = async (hash, sel) => {
    await page.goto(`${base}/${hash}`, { waitUntil: 'domcontentloaded' });
    if (sel) await page.waitForSelector(sel, { timeout: 15000 });
    await page.evaluate('window.scrollTo(0, 0)');
    await page.waitForTimeout(450);
  };

  await go('#/day', '.week button');
  await page.click('#mCrumbs');
  await page.waitForSelector('.mcal-sheet.show .mcal-grid', { timeout: 5000 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shotsMobile, 'day-picker-open.png') });
  console.log('shot day-picker-open');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.mcal-scrim', { state: 'detached', timeout: 5000 });

  await go('#/month', '.mgrid .mcell');
  await page.click('#mCrumbs');
  await page.waitForSelector('.mcal-sheet.show .mcal-months', { timeout: 5000 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shotsMobile, 'month-picker-open.png') });
  console.log('shot month-picker-open');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.mcal-scrim', { state: 'detached', timeout: 5000 });

  await go('#/day', '.week button');
  await page.click('#mTabbar button[data-view="more"]');
  await page.waitForSelector('#moreSheet.show .more-head img', { timeout: 5000 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shotsMobile, 'more-sheet.png') });
  console.log('shot more-sheet');

  await context.close();
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
console.log('brand + picker screenshots done');
