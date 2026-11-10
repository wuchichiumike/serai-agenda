/**
 * tools.ts 单测：注册全部 10 个 agenda_* 工具；本地 OpsSchema 校验不发请求；
 * confirmWrites 强制 dry_run；UndoConflict 键列表转述。
 */

import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Context } from '@deepseek-ai/cordis';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { AgendaClient, type FetchLike } from '../src/agenda-client.js';
import type { Config } from '../src/config.js';
import { registerAgendaTools } from '../src/tools.js';

function tmpCreds(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-tools-'));
  const file = path.join(dir, '.env');
  writeFileSync(file, 'USERNAME=alice\nPASSWORD=pw123\n');
  chmodSync(file, 0o600);
  return file;
}

function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    baseUrl: 'http://test.local',
    credentialsFile: tmpCreds(),
    confirmWrites: false,
    requestTimeoutMs: 15000,
    promptOrder: 130,
    panel: false,
    ...overrides,
  };
}

type Recorded = { url: string; method?: string; body?: string };

function harness(configOverrides: Partial<Config> = {}, respond?: (url: string) => { status: number; body: unknown }) {
  const registered = new Map<string, ToolDefinition>();
  const calls: Recorded[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, ...(init?.method !== undefined ? { method: init.method } : {}), ...(init?.body !== undefined ? { body: init.body } : {}) });
    const r = respond?.(url) ?? { status: 200, body: {} };
    return {
      status: r.status,
      ok: r.status >= 200 && r.status < 300,
      json: async () => r.body,
      text: async () => JSON.stringify(r.body),
      headers: { get: () => null },
      body: null,
    };
  };
  const ctx = {
    tools: { register: (def: ToolDefinition) => { registered.set(def.name, def); return () => {}; } },
    systemPrompt: { section: () => () => {} },
  } as unknown as Context;
  const client = new AgendaClient(testConfig(configOverrides), fetchImpl);
  client.setTokenForTest('sat_test', Date.now() + 3600_000);
  registerAgendaTools(ctx, client, testConfig(configOverrides));
  const exec = { signal: new AbortController().signal } as never;
  return {
    registered,
    calls,
    async run(name: string, args: Record<string, unknown>): Promise<string> {
      const def = registered.get(name);
      if (def === undefined) throw new Error(`tool ${name} not registered`);
      const value = (await def.execute(args, exec)) as { text: string };
      return value.text;
    },
  };
}

const EXPECTED_TOOLS = [
  'agenda_get_days', 'agenda_get_day_detail', 'agenda_find', 'agenda_get_month',
  'agenda_get_year', 'agenda_list_projects', 'agenda_get_project',
  'agenda_apply', 'agenda_undo', 'agenda_recent_changes',
];

describe('registerAgendaTools', () => {
  it('注册全部 10 个工具', () => {
    const h = harness();
    for (const name of EXPECTED_TOOLS) expect(h.registered.has(name)).toBe(true);
    expect(h.registered.size).toBe(EXPECTED_TOOLS.length);
  });

  it('agenda_apply：本地校验失败的 ops 不发请求，issues 返回给模型', async () => {
    const h = harness();
    const text = await h.run('agenda_apply', { ops: [{ op: 'slot.set', date: '2026-02-30', hour: 9, text: 'x' }] });
    expect(text).toContain('ops 校验失败');
    expect(text).toContain('date');
    expect(text).toContain('Op 速查表');
    expect(h.calls.filter((c) => c.url.includes('/api/ops'))).toHaveLength(0);
  });

  it('agenda_apply：合法 ops POST /api/ops，返回 change_id 与 preview 文字列表', async () => {
    const h = harness({}, () => ({
      status: 200,
      body: {
        changeId: 'c-1', noop: false, scopes: ['day:2026-11-09'],
        summary: '安排 9 点', created: {},
        preview: [{ kind: 'add', label: '11/09 周一 09:00', after: '晨跑' }],
      },
    }));
    const text = await h.run('agenda_apply', { ops: [{ op: 'slot.set', date: '2026-11-09', hour: 9, text: '晨跑' }] });
    const post = h.calls.find((c) => c.url.endsWith('/api/ops'));
    expect(post?.method).toBe('POST');
    expect(JSON.parse(post!.body!).dryRun).toBe(false);
    expect(text).toContain('[新增] 11/09 周一 09:00：晨跑');
    expect(text).toContain('change_id=c-1');
    expect(text).toContain('撤销');
  });

  // D8 回归：confirmWrites 下执行逻辑永远 dryRun=true，提示文案必须与该逻辑一致，
  // 不得再引导「用户同意后用 dry_run=false 重新调用」（同一配置下重试仍只会预览）。
  it('agenda_apply：confirmWrites=true 强制预览，文案指向关闭 confirmWrites 而非无效的 dry_run=false', async () => {
    const h = harness({ confirmWrites: true }, () => ({
      status: 200,
      body: { changeId: null, noop: false, scopes: [], summary: '', created: {}, preview: [{ kind: 'add', label: '11/09 周一 09:00', after: '晨跑' }] },
    }));
    const text = await h.run('agenda_apply', { ops: [{ op: 'slot.set', date: '2026-11-09', hour: 9, text: '晨跑' }] });
    const post = h.calls.find((c) => c.url.endsWith('/api/ops'));
    expect(JSON.parse(post!.body!).dryRun).toBe(true);
    expect(text).toContain('dry run');
    expect(text).toContain('关闭 confirmWrites');
    expect(text).not.toMatch(/dry_run\s*=\s*false/);
    expect(text).not.toContain('用户同意后用 dry_run=false 重新调用');
  });

  it('agenda_apply：confirmWrites=true 时显式 dry_run=false 也强制预览，文案同样不引导 dry_run=false', async () => {
    const h = harness({ confirmWrites: true }, () => ({
      status: 200,
      body: { changeId: null, noop: false, scopes: [], summary: '', created: {}, preview: [] },
    }));
    const text = await h.run('agenda_apply', { ops: [{ op: 'slot.clear', date: '2026-11-09', hour: 9 }], dry_run: false });
    const post = h.calls.find((c) => c.url.endsWith('/api/ops'));
    expect(JSON.parse(post!.body!).dryRun).toBe(true);
    expect(text).not.toMatch(/dry_run\s*=\s*false/);
    expect(text).toContain('关闭 confirmWrites');
  });

  it('agenda_apply：confirmWrites=true 时 dry_run 参数取值不改变强制预览文案', async () => {
    const body = { changeId: null, noop: false, scopes: [], summary: '', created: {}, preview: [] };
    const h1 = harness({ confirmWrites: true }, () => ({ status: 200, body }));
    const h2 = harness({ confirmWrites: true }, () => ({ status: 200, body }));
    const ops = [{ op: 'slot.clear', date: '2026-11-09', hour: 9 }];
    const tFalse = await h1.run('agenda_apply', { ops, dry_run: false });
    const tTrue = await h2.run('agenda_apply', { ops, dry_run: true });
    for (const t of [tFalse, tTrue]) {
      expect(t).toContain('关闭 confirmWrites');
      expect(t).not.toMatch(/dry_run\s*=\s*false/);
    }
    expect(JSON.parse(h1.calls.find((c) => c.url.endsWith('/api/ops'))!.body!).dryRun).toBe(true);
    expect(JSON.parse(h2.calls.find((c) => c.url.endsWith('/api/ops'))!.body!).dryRun).toBe(true);
  });

  it('agenda_apply：非 confirmWrites 的 dry_run=true 预览仍提示用 dry_run=false 正式写入', async () => {
    const h = harness({}, () => ({
      status: 200,
      body: { changeId: null, noop: false, scopes: [], summary: '', created: {}, preview: [] },
    }));
    const text = await h.run('agenda_apply', { ops: [{ op: 'slot.clear', date: '2026-11-09', hour: 9 }], dry_run: true });
    expect(text).toContain('dry_run=false');
    expect(text).not.toContain('关闭 confirmWrites');
  });

  it('agenda_undo：UndoConflict 时列出冲突键并提示 force', async () => {
    const h = harness({}, (url) =>
      url.includes('/undo')
        ? { status: 409, body: { error: { code: 'UndoConflict', message: '数据已被修改', details: { keys: ['day:2026-11-09:9'] } } } }
        : { status: 200, body: {} },
    );
    const text = await h.run('agenda_undo', { change_id: 'c-1' });
    expect(text).toContain('day:2026-11-09:9');
    expect(text).toContain('force=true');
  });

  it('agenda_undo：成功返回新的 change_id', async () => {
    const h = harness({}, () => ({ status: 200, body: { changeId: 'c-2', scopes: ['day:2026-11-09'] } }));
    const text = await h.run('agenda_undo', { change_id: 'c-1' });
    expect(text).toContain('c-2');
  });

  it('agenda_get_days：区间超过 31 天本地拒绝', async () => {
    const h = harness();
    const text = await h.run('agenda_get_days', { from: '2026-01-01', to: '2026-03-01' });
    expect(text).toContain('31');
    expect(h.calls.filter((c) => c.url.includes('/api/days'))).toHaveLength(0);
  });

  it('agenda_recent_changes：只列 dsh 全部 + 其它来源最近 5 条', async () => {
    const mk = (id: string, source: string) => ({
      id, at: Date.parse('2026-11-09T00:00:00Z'), source, summary: `s-${id}`, username: 'alice', undoable: true,
    });
    const items = [
      ...Array.from({ length: 3 }, (_, i) => mk(`d${i}`, 'dsh')),
      ...Array.from({ length: 7 }, (_, i) => mk(`w${i}`, 'web')),
    ];
    const h = harness({}, () => ({ status: 200, body: { items } }));
    const text = await h.run('agenda_recent_changes', {});
    for (const id of ['d0', 'd1', 'd2']) expect(text).toContain(`id=${id}`);
    for (const id of ['w0', 'w1', 'w2', 'w3', 'w4']) expect(text).toContain(`id=${id}`);
    for (const id of ['w5', 'w6']) expect(text).not.toContain(`id=${id}`);
  });
});
