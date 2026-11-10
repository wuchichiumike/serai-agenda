/**
 * [DefectFix-DG4] 插件端 schema 快照同步：
 * - 启动拉取成功 → 运行时速查表替换捆绑 OP_QUICKREF（报错文本用服务端版）；
 * - 版本自检：服务端指纹 ≠ 捆绑指纹 → console.warn + agenda_apply 返回头提示一行；
 * - 失败（404/离线/坏形状）→ 回落捆绑版，零劣化。
 */

import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { opsSchemaSnapshot, opsSchemaVersion, type OpsSchemaResponse } from '@serai-agenda/shared';
import type { Context } from '@deepseek-ai/cordis';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { AgendaClient, type FetchLike } from '../src/agenda-client.js';
import type { Config } from '../src/config.js';
import { OP_QUICKREF, registerAgendaTools } from '../src/tools.js';
import {
  BUNDLED_SCHEMA_VERSION,
  getQuickref,
  getStalenessNote,
  refreshSchemaSnapshot,
  resetSchemaSyncForTest,
} from '../src/schema-sync.js';

function tmpCreds(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-sync-'));
  const file = path.join(dir, '.env');
  writeFileSync(file, 'USERNAME=alice\nPASSWORD=pw123\n');
  chmodSync(file, 0o600);
  return file;
}

function testConfig(): Config {
  return {
    baseUrl: 'http://test.local',
    credentialsFile: tmpCreds(),
    confirmWrites: false,
    requestTimeoutMs: 15000,
    promptOrder: 130,
    panel: false,
  };
}

type Respond = (url: string) => { status: number; body: unknown };

function harness(respond?: Respond) {
  const registered = new Map<string, ToolDefinition>();
  const ctx = {
    tools: {
      register: (def: ToolDefinition) => {
        registered.set(def.name, def);
        return () => {};
      },
    },
    systemPrompt: { section: () => () => {} },
  } as unknown as Context;
  const fetchImpl: FetchLike = async (url, _init) => {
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
  const config = testConfig();
  const client = new AgendaClient(config, fetchImpl);
  client.setTokenForTest('sat_test', Date.now() + 3600_000);
  registerAgendaTools(ctx, client, config);
  const exec = { signal: new AbortController().signal } as never;
  return {
    client,
    registered,
    async run(name: string, args: Record<string, unknown>): Promise<string> {
      const def = registered.get(name);
      if (def === undefined) throw new Error(`tool ${name} not registered`);
      const value = (await def.execute(args, exec)) as { text: string };
      return value.text;
    },
  };
}

const OK_APPLY_BODY = {
  changeId: 'c-1',
  noop: false,
  scopes: [],
  summary: 's',
  created: {},
  // ApplyOpsResponse.preview 类型是 OpPreview[]（服务端从不返回 null）；
  // 空数组走「服务端未返回逐条事实…已写入」分支，正是本测试要断言的成功路径文案。
  preview: [],
};

function serverSnapshot(over: Partial<OpsSchemaResponse> = {}): OpsSchemaResponse {
  return { ...opsSchemaSnapshot(), ...over };
}

beforeEach(() => {
  resetSchemaSyncForTest();
});

describe('捆绑指纹', () => {
  it('BUNDLED_SCHEMA_VERSION 由捆绑 shared 计算，与当前 schema 指纹一致', () => {
    expect(BUNDLED_SCHEMA_VERSION).toBe(opsSchemaVersion());
  });
});

describe('refreshSchemaSnapshot', () => {
  it('成功：服务端速查表替换捆绑版，指纹一致时不告警', async () => {
    const { client } = harness(() => ({ status: 200, body: serverSnapshot() }));
    const outcome = await refreshSchemaSnapshot(client);
    expect(outcome).toBe('synced');
    expect(getQuickref()).toBe(opsSchemaSnapshot().quickref);
    expect(getStalenessNote()).toBeNull();
  });

  it('回落：旧服务端无此端点（404）→ 保持捆绑 OP_QUICKREF，零告警', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client } = harness(() => ({
      status: 404,
      body: { error: { code: 'NotFound', message: 'no route' } },
    }));
    const outcome = await refreshSchemaSnapshot(client);
    expect(outcome).toBe('fallback');
    expect(getQuickref()).toBe(OP_QUICKREF);
    expect(getStalenessNote()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('回落：网络异常（离线）→ 捆绑版', async () => {
    const { client } = harness(() => {
      throw new Error('offline');
    });
    expect(await refreshSchemaSnapshot(client)).toBe('fallback');
    expect(getQuickref()).toBe(OP_QUICKREF);
  });

  it('回落：200 但形状非法 → 捆绑版，不发第二次请求', async () => {
    const calls: string[] = [];
    const { client } = harness((url) => {
      calls.push(url);
      return { status: 200, body: { version: 'zzz', quickref: '' } };
    });
    expect(await refreshSchemaSnapshot(client)).toBe('fallback');
    expect(getQuickref()).toBe(OP_QUICKREF);
    expect(calls.filter((u) => u.includes('/api/ops/schema'))).toHaveLength(1);
  });

  it('落后：服务端指纹 ≠ 捆绑指纹 → console.warn + 速查表用服务端版', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client } = harness(() => ({
      status: 200,
      body: serverSnapshot({ version: 'deadbeefdeadbeef' }),
    }));
    expect(await refreshSchemaSnapshot(client)).toBe('synced');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('插件 schema 落后于服务端');
    expect(String(warn.mock.calls[0]?.[0])).toContain('请重装');
    expect(getQuickref()).toBe(opsSchemaSnapshot().quickref);
    warn.mockRestore();
  });
});

describe('agenda_apply 与运行时速查表联动', () => {
  it('本地校验失败时，报错尾部速查表用服务端同步版', async () => {
    const markerQuickref = `${opsSchemaSnapshot().quickref}\n<!--SERVER-MARKER-->`;
    const { client, run } = harness((url) =>
      url.includes('/api/ops/schema')
        ? { status: 200, body: serverSnapshot({ quickref: markerQuickref }) }
        : { status: 200, body: OK_APPLY_BODY },
    );
    await refreshSchemaSnapshot(client);
    const text = await run('agenda_apply', { ops: [{ op: 'nope' }] });
    expect(text).toContain('ops 校验失败，未发送请求');
    expect(text).toContain('<!--SERVER-MARKER-->');
    expect(text).not.toContain('设置某小时格子（规范化后为空 = 删除）'); // 捆绑版不再出现在报错里
  });

  it('落后时每次 agenda_apply 返回头部提示一行（成功路径也提示）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client, run } = harness((url) =>
      url.includes('/api/ops/schema')
        ? { status: 200, body: serverSnapshot({ version: 'deadbeefdeadbeef' }) }
        : { status: 200, body: OK_APPLY_BODY },
    );
    await refreshSchemaSnapshot(client);
    const text = await run('agenda_apply', {
      ops: [{ op: 'slot.set', date: '2026-11-09', hour: 9, text: '开会' }],
    });
    expect(text.split('\n')[0]).toContain('插件 schema 落后于服务端');
    expect(text.split('\n')[0]).toContain('请重装');
    expect(text).toContain('已写入');
    warn.mockRestore();
  });

  it('回落路径：agenda_apply 行为与捆绑版完全一致', async () => {
    const { client, run } = harness((url) =>
      url.includes('/api/ops/schema')
        ? { status: 404, body: { error: { code: 'NotFound', message: 'no route' } } }
        : { status: 200, body: OK_APPLY_BODY },
    );
    expect(await refreshSchemaSnapshot(client)).toBe('fallback');
    const text = await run('agenda_apply', {
      ops: [{ op: 'slot.set', date: '2026-11-09', hour: 9, text: '开会' }],
    });
    expect(text.split('\n')[0]).not.toContain('落后');
    const bad = await run('agenda_apply', { ops: [{ op: 'nope' }] });
    expect(bad).toContain(OP_QUICKREF.slice(0, 40));
  });

  it('工具描述注册期包含速查表（捆绑版快照）', () => {
    const { registered } = harness();
    const def = registered.get('agenda_apply');
    expect(def?.description).toContain('Op 速查表');
  });
});
