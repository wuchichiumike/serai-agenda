/**
 * 集成冒烟（captain 交接 4）：起真实 server（临时 DATA_DIR、随机端口），
 * 用插件的 AgendaClient/tools 走通 token → apply（source=dsh）→ 读取 → undo 闭环。
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayYmd, weekdayName } from '@serai-agenda/shared';
import { AgendaClient } from '../src/agenda-client.js';
import type { Config } from '../src/config.js';
import { registerAgendaTools } from '../src/tools.js';
import type { Context } from '@deepseek-ai/cordis';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';

const REPO = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const USERNAME = 'plugintest';
const PASSWORD = 'plugin-test-pw-123';

let child: ChildProcess | undefined;
let baseUrl = '';
let credsFile = '';

async function waitForHealth(url: string, deadlineMs = 30_000): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      /* 未就绪 */
    }
    if (Date.now() - start > deadlineMs) throw new Error('agenda server did not start in time');
    await new Promise((r) => setTimeout(r, 250));
  }
}

beforeAll(async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-p5-integration-'));
  const port = 18080 + Math.floor(Math.random() * 200);
  baseUrl = `http://127.0.0.1:${port}`;
  credsFile = path.join(dir, '.env');
  writeFileSync(credsFile, `USERNAME=${USERNAME}\nPASSWORD=${PASSWORD}\nAGENDA_BASE_URL=${baseUrl}\n`);
  chmodSync(credsFile, 0o600);
  const tsx = path.join(REPO, 'node_modules', '.bin', 'tsx');
  child = spawn(tsx, [path.join(REPO, 'server', 'src', 'main.ts')], {
    cwd: REPO,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: path.join(dir, 'data'),
      USERNAME,
      PASSWORD,
      COOKIE_SECURE: '0',
      LOG_LEVEL: 'error',
      TZ_NAME: 'Asia/Shanghai',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.resume();
  child.stderr?.resume();
  await waitForHealth(baseUrl);
}, 60_000);

afterAll(() => {
  child?.kill('SIGTERM');
});

function makeClient(): AgendaClient {
  const config = {
    baseUrl,
    credentialsFile: credsFile,
    confirmWrites: false,
    requestTimeoutMs: 15000,
    promptOrder: 130,
    panel: false,
  } satisfies Config;
  return new AgendaClient(config);
}

function makeToolRunner(client: AgendaClient) {
  const registered = new Map<string, ToolDefinition>();
  const ctx = {
    tools: { register: (def: ToolDefinition) => { registered.set(def.name, def); return () => {}; } },
  } as unknown as Context;
  registerAgendaTools(ctx, client, {
    baseUrl,
    credentialsFile: credsFile,
    confirmWrites: false,
    requestTimeoutMs: 15000,
    promptOrder: 130,
    panel: false,
  });
  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    const def = registered.get(name);
    if (def === undefined) throw new Error(`tool ${name} not registered`);
    const value = (await def.execute(args, { signal: new AbortController().signal } as never)) as { text: string };
    return value.text;
  };
}

// [MonthUx-TestFix] 原固定写 '2026-11-12' 并断言预览「（后天）」：仅当运行日 =
// 2026-11-10 成立（基线 dea1a56 于 2026-11-11 零点后必炸，非本迭代改动引入）。
// 改为动态取服务端「今天」（TZ_NAME=Asia/Shanghai）+2 天，「后天」相对日断言意图不变。
const TARGET = addDays(todayYmd(Date.now(), 'Asia/Shanghai'), 2)!;
const TARGET_LABEL = `${Number(TARGET.slice(5, 7))}/${Number(TARGET.slice(8, 10))} 周${weekdayName(TARGET)}`;

describe('dsh-plugin ↔ agenda-server 闭环', () => {
  it('token → apply → source=dsh → 读取 → undo', async () => {
    const client = makeClient();
    const run = makeToolRunner(client);

    // 1. 换 token（bearer client=dsh）
    const token = await client.getToken();
    expect(token.startsWith('sat_')).toBe(true);

    // 2. 写入
    const applyText = await run('agenda_apply', {
      ops: [{ op: 'slot.set', date: TARGET, hour: 9, text: '插件集成测试：晨跑' }],
    });
    // [DefectFix-DG3G7 · D7] applyResult 不再输出「已写入：{summary}」背书；
    // 成功证据 = preview 逐条事实行 + change_id，摘要降为参考行。
    expect(applyText).toContain(`[新增] ${TARGET_LABEL}（后天） 9:00：插件集成测试：晨跑`);
    expect(applyText).toContain('参考摘要');
    expect(applyText).not.toContain('已写入');
    const changeId = /change_id=([\w-]+)/.exec(applyText)?.[1];
    expect(changeId).toBeTruthy();

    // 3. 读取确认
    const daysText = await run('agenda_get_days', { from: TARGET });
    expect(daysText).toContain('插件集成测试：晨跑');
    const detail = await run('agenda_get_day_detail', { date: TARGET });
    expect(detail).toContain('09:00');

    // 4. change source 必须是 dsh
    const changes = await client.get<{ items: { id: string; source: string }[] }>(
      '/api/changes?limit=10',
    );
    const mine = changes.items.find((c) => c.id === changeId);
    expect(mine?.source).toBe('dsh');

    // 5. 撤销
    const recent = await run('agenda_recent_changes', {});
    expect(recent).toContain('本会话（dsh）的改动');
    const undoText = await run('agenda_undo', { change_id: changeId! });
    expect(undoText).toContain('已撤销');
    const after = await run('agenda_get_days', { from: TARGET });
    expect(after).toContain('（无）');
  });

  it('搜索命中写入过又撤销干净', async () => {
    const client = makeClient();
    const run = makeToolRunner(client);
    const applyText = await run('agenda_apply', {
      ops: [
        { op: 'todo.add', month: '2026-11', text: '集成测试待办XYZ' },
      ],
    });
    const m = /change_id=([\w-]+)/.exec(applyText);
    expect(m).not.toBeNull();
    const found = await run('agenda_find', { query: '集成测试待办XYZ' });
    expect(found).toContain('集成测试待办XYZ');
    await run('agenda_undo', { change_id: m![1]! });
    const gone = await run('agenda_find', { query: '集成测试待办XYZ' });
    expect(gone).toContain('没有命中');
  });

  it('confirmWrites 预览链路：dry run 不产生 change', async () => {
    const client = makeClient();
    const run = makeToolRunner(client);
    const text = await run('agenda_apply', {
      ops: [{ op: 'slot.set', date: '2026-11-13', hour: 10, text: '不该落库' }],
      dry_run: true,
    });
    expect(text).toContain('dry run：未写入');
    const daysText = await run('agenda_get_days', { from: '2026-11-13' });
    expect(daysText).toContain('（无）');
  });
});
