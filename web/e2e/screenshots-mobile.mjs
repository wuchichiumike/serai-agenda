#!/usr/bin/env node
/**
 * 手机版截图（390x844 isMobile）：起临时 server（独立 DATA_DIR，端口 8099）→ 登录 →
 * 灌示例数据 → day/month/project/yearly 四视图 + chat sheet 展开态，
 * 存 web/screenshots/mobile/，与 prototype/Phone browsing 视觉基准对比。
 * 凭据只从 .env 读取，绝不打印。
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = path.join(repo, 'web', 'screenshots', 'mobile');
const base = 'http://127.0.0.1:8099';
const dataDir = path.join(repo, 'web', 'e2e', '.tmp-shots-mobile-db');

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
mkdirSync(dataDir, { recursive: true });
mkdirSync(shots, { recursive: true });

const server = spawn(
  process.execPath,
  ['--env-file=.env', 'server/dist/main.js'],
  {
    cwd: repo,
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      PORT: '8099',
      COOKIE_SECURE: '0',
      LOG_LEVEL: 'warn',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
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
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const page = await context.newPage();
page.on('pageerror', (e) => console.error('PAGEERROR', String(e)));

const shot = async (name) => {
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
  console.log('shot', name);
};

try {
  await waitHealth();

  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#loginForm');
  await page.fill('#loginUser', env.USERNAME);
  await page.fill('#loginPass', env.PASSWORD);
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#view .day-head', { timeout: 15000 });

  const seed = spawn(process.execPath, ['web/e2e/seed.mjs', base], {
    cwd: repo,
    stdio: 'inherit',
  });
  const code = await new Promise((r) => seed.on('exit', r));
  if (code !== 0) throw new Error(`seed 失败 exit ${code}`);

  const go = async (hash, sel) => {
    await page.goto(`${base}/${hash}`, { waitUntil: 'domcontentloaded' });
    if (sel) await page.waitForSelector(sel, { timeout: 15000 });
    await page.evaluate('window.scrollTo(0, 0)'); // waitForSelector 可能把目标滚进视口
    await page.waitForTimeout(450);
  };

  await go('#/day', '.week button');
  await shot('day');

  await go('#/month', '.mgrid .mcell');
  await shot('month');

  await go('#/project', '.plist .prow');
  await shot('project');

  await go('#/yearly', '.todo-list');
  await shot('yearly');

  // chat sheet 展开态（FAB → 底部抽屉）
  await go('#/day', '.day-head');
  await page.click('#mFab');
  await page.waitForSelector('#app.chat-open', { timeout: 5000 });
  await page.waitForTimeout(500);
  await shot('chat');
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
console.log('mobile screenshots done ->', shots);
