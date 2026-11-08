#!/usr/bin/env node
/**
 * Phase 3 截图：起临时 server（独立 DATA_DIR，端口 8099）→ 登录 → 灌示例数据 →
 * 逐视图截图存 web/screenshots/，供与 prototype 基线逐视图对比。
 * 凭据只从 .env 读取，绝不打印。
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = path.join(repo, 'web', 'screenshots');
const base = 'http://127.0.0.1:8099';
const dataDir = path.join(repo, 'web', 'e2e', '.tmp-shots-db');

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
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => console.error('PAGEERROR', String(e)));

const shot = async (name, opts = {}) => {
  await page.screenshot({ path: path.join(shots, `${name}.png`), ...opts });
  console.log('shot', name);
};

try {
  await waitHealth();

  // 1. 登录页
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#loginForm');
  await shot('login');

  // 2. 登录
  await page.fill('#loginUser', env.USERNAME);
  await page.fill('#loginPass', env.PASSWORD);
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#view .day-head', { timeout: 15000 });

  // 3. 空数据日视图（新库，未灌示例）
  await shot('day-empty');

  // 4. 灌示例数据
  const seed = spawn(process.execPath, ['web/e2e/seed.mjs', base], {
    cwd: repo,
    stdio: 'inherit',
  });
  const code = await new Promise((r) => seed.on('exit', r));
  if (code !== 0) throw new Error(`seed 失败 exit ${code}`);

  const go = async (hash) => {
    await page.goto(`${base}/${hash}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(450);
  };

  // 5. 七个 prototype 视图
  await go('#/day');
  await shot('day');
  await go('#/month');
  await shot('month');
  await go('#/project');
  await shot('project');
  await go('#/yearly');
  await shot('yearly');
  await go('#/cards');
  await shot('cards');
  await go('#/review');
  await shot('review');
  await go('#/calendar');
  await shot('calendar', { fullPage: true });

  // 6. 新增页：最近修改 / 内嵌模式 / chat 占位
  await go('#/activity');
  await page.waitForSelector('.activity-row');
  await shot('activity');

  await go('#/day');
  await shot('chat'); // chat 面板打开（占位欢迎语）

  await page.goto(`${base}/?embed=1#/day`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#view .day-head', { timeout: 15000 });
  await shot('embed'); // body.embed：隐藏品牌区/退出，chat 收起
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
console.log('screenshots done ->', shots);
