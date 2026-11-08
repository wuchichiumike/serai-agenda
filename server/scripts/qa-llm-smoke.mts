/**
 * qa t9 真实 LLM 冒烟（docs/10 Phase 4 测试 5）：
 * 用 .env 的 LLM_* 起真 server（临时 DATA_DIR），走「查询→提案→应用→撤销」全链路，
 * 并断言 server 日志零泄密（API key / 密码 / sat_ / sa_session= 计数 0）。
 * 运行：node --env-file=.env node_modules/tsx/dist/cli.mjs server/scripts/qa-llm-smoke.mts
 * 不进 pnpm test（外部依赖+密钥，失败记录到报告不阻塞）。
 */

import { mkdtempSync, readFileSync, createWriteStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const PORT = 18900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = BASE;
const USER = process.env['USERNAME'] ?? '';
const PASS = process.env['PASSWORD'] ?? '';
const KEY = process.env['LLM_API_KEY'] ?? '';
if (!USER || !PASS || !KEY) {
  console.error('missing USERNAME/PASSWORD/LLM_API_KEY in env');
  process.exit(2);
}
const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-llm-smoke-'));
const logFile = path.join(dir, 'server.log');

const child: ChildProcess = spawn(
  path.join(REPO, 'node_modules', '.bin', 'tsx'),
  [path.join(REPO, 'server', 'src', 'main.ts')],
  {
    cwd: REPO,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(PORT), DATA_DIR: path.join(dir, 'data'), COOKIE_SECURE: '0', LOG_LEVEL: 'info' },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
child.stdout?.pipe(createWriteStream(logFile));
child.stderr?.pipe(createWriteStream(logFile, { flags: 'a' }));

async function waitHealth(ms = 30_000): Promise<void> {
  const t0 = Date.now();
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      /* not up */
    }
    if (Date.now() - t0 > ms) throw new Error('server not up');
    await new Promise((r) => setTimeout(r, 250));
  }
}

function eventsFromStream(res: Response): Promise<{ event: string; data: Record<string, unknown> }[]> {
  return (async () => {
    const out: { event: string; data: Record<string, unknown> }[] = [];
    const rd = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (;;) {
        const i = buf.indexOf('\n\n');
        if (i < 0) break;
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = /^event: (.+)$/m.exec(block);
        const dt = /^data: (.+)$/m.exec(block);
        if (ev && dt) out.push({ event: ev[1]!, data: JSON.parse(dt[1]!) as Record<string, unknown> });
      }
    }
    return out;
  })();
}

let failed = 0;
const check = (name: string, ok: boolean, extra = ''): void => {
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failed += 1;
};

try {
  await waitHealth();
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ username: USER, password: PASS }),
  });
  check('登录 200', login.status === 200, String(login.status));
  const cookie = (login.headers.getSetCookie()[0] ?? '').split(';')[0];
  const H = { cookie, origin: ORIGIN, 'x-agenda-csrf': '1', 'content-type': 'application/json' };

  const status = (await (await fetch(`${BASE}/api/agent/status`, { headers: { cookie } })).json()) as { mode: string };
  check('status.mode=llm', status.mode === 'llm', status.mode);

  const cc = await fetch(`${BASE}/api/agent/conversations`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'x-agenda-csrf': '1' },
  });
  const conv = (await cc.json()) as { id: string };
  check('会话创建 201', cc.status === 201);

  // 1) 查询回合
  const q = await fetch(`${BASE}/api/agent/conversations/${conv.id}/messages`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ text: '明天有什么安排？', view: { name: 'day', date: '2026-11-09' } }),
  });
  const qev = await eventsFromStream(q);
  check('查询回合有 delta 与 done', qev.some((e) => e.event === 'delta') && qev.some((e) => e.event === 'done'));

  // 2) 写意图 → 提案
  const w = await fetch(`${BASE}/api/agent/conversations/${conv.id}/messages`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ text: '明天下午5点安排健身', view: { name: 'day', date: '2026-11-09' } }),
  });
  const wev = await eventsFromStream(w);
  const proposal = wev.find((e) => e.event === 'proposal');
  check('收到 proposal 事件', !!proposal);
  const pid = (proposal?.data['id'] ?? '') as string;
  const preview = (proposal?.data['preview'] ?? []) as { label?: string; after?: string }[];
  check(
    '提案 preview 含 17:00 与 健身',
    preview.some((pv) => JSON.stringify(pv).includes('17') && JSON.stringify(pv).includes('健身')),
    JSON.stringify(preview).slice(0, 200),
  );
  check('提案 status=pending', proposal?.data['status'] === 'pending', String(proposal?.data['status']));

  // 3) 应用
  const a = await fetch(`${BASE}/api/agent/proposals/${pid}/apply`, { method: 'POST', headers: H, body: '{}' });
  const ab = (await a.json()) as { changeId?: string };
  check('apply 200 且回填 changeId', a.status === 200 && !!ab.changeId, `status=${a.status}`);
  const dayView = (await (await fetch(`${BASE}/api/days/2026-11-10`, { headers: { cookie } })).json()) as { slots: Record<string, string> };
  check('17 点格已写入', /健身/.test(dayView.slots['17'] ?? ''), dayView.slots['17'] ?? '(空)');
  const chg = (await (await fetch(`${BASE}/api/changes/${ab.changeId}`, { headers: { cookie } })).json()) as { source: string };
  check('change.source=web-agent', chg.source === 'web-agent', chg.source);

  // 4) 撤销
  const u = await fetch(`${BASE}/api/changes/${ab.changeId!}/undo`, { method: 'POST', headers: H, body: '{}' });
  check('undo 200', u.status === 200, String(u.status));
  const dayView2 = (await (await fetch(`${BASE}/api/days/2026-11-10`, { headers: { cookie } })).json()) as { slots: Record<string, string> };
  check('撤销后 17 点格还原', dayView2.slots['17'] === undefined, JSON.stringify(dayView2.slots['17']));

  // 提案联动 undone（07 §5）
  const convDetail = (await (await fetch(`${BASE}/api/agent/conversations/${conv.id}`, { headers: { cookie } })).json()) as {
    proposals: { id: string; status: string; changeId?: string }[];
  };
  const p = convDetail.proposals.find((x) => x.id === pid);
  check('提案状态 undone 且带 changeId', p?.status === 'undone' && !!p.changeId, JSON.stringify(p));
} catch (e) {
  check('链路执行', false, String(e).slice(0, 200));
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 800));
  const log = readFileSync(logFile, 'utf8');
  check('日志不含 LLM_API_KEY', !log.includes(KEY));
  check('日志不含密码', !log.includes(PASS));
  check('日志不含 sat_ / sa_session=', !log.includes('sat_') && !log.includes('sa_session='));
  console.log(`smoke ${failed === 0 ? 'PASS' : `FAIL (${failed})`}`);
  process.exit(failed === 0 ? 0 : 1);
}
