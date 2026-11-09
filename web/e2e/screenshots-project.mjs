#!/usr/bin/env node
/**
 * [Project-redesign p3] 项目页改版截图：临时 server（独立 DATA_DIR，端口 8099）
 * → 登录 → seed + 项目分组补充数据（逾期/本周/以后/无期限/归档）→
 * 桌面 1440×900：project-list.png、project-detail.png
 * 移动 390×844：mobile/{project-list,project-detail,project-grouped}.png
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
const dataDir = path.join(repo, 'web', 'e2e', '.tmp-shots-proj-db');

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
mkdirSync(shots, { recursive: true });
mkdirSync(path.join(shots, 'mobile'), { recursive: true });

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

async function seedProjectOps() {
  const tok = await (
    await fetch(`${base}/api/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: env.USERNAME, password: env.PASSWORD, client: 'shots' }),
    })
  ).json();
  const auth = { Authorization: `Bearer ${tok.token}`, 'Content-Type': 'application/json' };
  const me = await (await fetch(`${base}/api/auth/me`, { headers: auth })).json();
  const [y, m, d] = me.today.split('-').map(Number);
  const add = (n) => {
    const x = new Date(y, m - 1, d + n);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  };
  const uuid = () => globalThis.crypto.randomUUID();
  const over = uuid();
  const wk = uuid();
  const nd = uuid();
  const arch = uuid();
  const ops = [
    { op: 'project.create', id: over, title: '修水管', priority: 'C', date: add(-5) },
    { op: 'project.patch', id: over, mood: 4 },
    { op: 'project.create', id: wk, title: '周报与复盘', priority: 'B', date: add(1) },
    { op: 'project.patch', id: wk, weekMask: 0b0111110, mood: 1 },
    { op: 'project.item', projectId: wk, grp: 0, idx: 0, text: '整理本周产出', done: true },
    { op: 'project.item', projectId: wk, grp: 0, idx: 1, text: '定下周计划' },
    { op: 'project.create', id: nd, title: '学吉他', priority: 'A', date: null },
    { op: 'project.patch', id: nd, mood: 0 },
    { op: 'project.item', projectId: nd, grp: 0, idx: 0, text: '爬音阶 15 分钟', done: true },
    { op: 'project.item', projectId: nd, grp: 0, idx: 1, text: '《晴天》前奏', done: true },
    { op: 'project.item', projectId: nd, grp: 0, idx: 2, text: '和弦转换' },
    { op: 'project.create', id: arch, title: '旧网站改版', priority: 'B', date: add(-40) },
    { op: 'project.delete', id: arch },
  ];
  const r = await fetch(`${base}/api/ops`, { method: 'POST', headers: auth, body: JSON.stringify({ ops }) });
  if (!r.ok) throw new Error(`seed ops ${r.status}: ${await r.text()}`);
  return { over, wk, nd, arch };
}

const browser = await chromium.launch();

async function login(page) {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#loginForm');
  await page.fill('#loginUser', env.USERNAME);
  await page.fill('#loginPass', env.PASSWORD);
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#view .day-head', { timeout: 15000 });
}

try {
  await waitHealth();
  const seed = spawn(process.execPath, ['web/e2e/seed.mjs', base], { cwd: repo, stdio: 'inherit' });
  const code = await new Promise((r) => seed.on('exit', r));
  if (code !== 0) throw new Error(`seed 失败 exit ${code}`);
  const ids = await seedProjectOps();

  // —— 桌面 1440×900 ——
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  desk.on('pageerror', (e) => console.error('PAGEERROR', String(e)));
  await login(desk);
  await desk.goto(`${base}/#/project/${ids.wk}`, { waitUntil: 'domcontentloaded' });
  await desk.waitForSelector('.plist .prow', { timeout: 15000 });
  await desk.waitForTimeout(500);
  await desk.screenshot({ path: path.join(shots, 'project-list.png') });
  console.log('shot project-list');
  await desk.goto(`${base}/#/project/${ids.nd}`, { waitUntil: 'domcontentloaded' });
  await desk.waitForSelector('.pd .pd-band', { timeout: 15000 });
  await desk.waitForTimeout(500);
  await desk.screenshot({ path: path.join(shots, 'project-detail.png') });
  console.log('shot project-detail');
  await desk.close();

  // —— 移动 390×844 ——
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('PAGEERROR', String(e)));
  await login(page);

  const go = async (hash, sel) => {
    await page.goto(`${base}/${hash}`, { waitUntil: 'domcontentloaded' });
    if (sel) await page.waitForSelector(sel, { timeout: 15000 });
    await page.evaluate('window.scrollTo(0, 0)');
    await page.waitForTimeout(450);
  };

  await go('#/project', '.plist .prow');
  await page.screenshot({ path: path.join(shots, 'mobile', 'project-list.png') });
  console.log('shot mobile/project-list');

  await go(`#/project/${ids.nd}`, '.pd .pd-band');
  await page.screenshot({ path: path.join(shots, 'mobile', 'project-detail.png') });
  console.log('shot mobile/project-detail');

  // 分组全展开 + 归档组展开
  await page.evaluate(
    "localStorage.setItem('sa.projGroups', JSON.stringify({ overdue: true, week: true, later: true, nodate: true, archived: true }))",
  );
  await go('#/project', '.plist .prow');
  await page.screenshot({
    path: path.join(shots, 'mobile', 'project-grouped.png'),
    fullPage: true,
  });
  console.log('shot mobile/project-grouped');
  await context.close();
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
