/**
 * AgendaClient 单测（docs/08 §3）：token 缓存/临期刷新、401 重试一次、
 * 429 直接抛错带 retryAfterSec、AgendaError 转换、baseUrl 优先级。
 */

import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgendaClient, AgendaError } from '../src/agenda-client.js';
import type { Config } from '../src/config.js';
import type { FetchLike } from '../src/agenda-client.js';

function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    baseUrl: 'http://cfg.example',
    credentialsFile: tmpCreds(),
    confirmWrites: false,
    requestTimeoutMs: 15000,
    promptOrder: 130,
    panel: false,
    ...overrides,
  };
}

function tmpCreds(baseUrl?: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-client-'));
  const file = path.join(dir, '.env');
  writeFileSync(
    file,
    `USERNAME=alice\nPASSWORD=pw123${baseUrl !== undefined ? `\nAGENDA_BASE_URL=${baseUrl}` : ''}\n`,
  );
  chmodSync(file, 0o600);
  return file;
}

type Recorded = { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } };

function json(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: { get: () => null },
    body: null,
  };
}

function fakeFetch(handler: (url: string, recorded: Recorded[]) => ReturnType<typeof json>): { fetch: FetchLike; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, ...(init !== undefined ? { init } : {}) });
    return handler(url, calls);
  };
  return { fetch: fetchImpl, calls };
}

const HOUR = 3600_000;

describe('AgendaClient', () => {
  it('首次调用换取 token，缓存复用（/api/auth/token 只出现一次）', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith('/api/auth/token')
        ? json(200, { token: 'sat_A', expiresAt: Date.now() + HOUR, user: { username: 'alice', role: 'owner' } })
        : json(200, []),
    );
    const client = new AgendaClient(testConfig({ baseUrl: 'http://t1.example' }), fetch);
    await client.get('/api/days?from=2026-11-09&to=2026-11-09');
    await client.get('/api/days?from=2026-11-10&to=2026-11-10');
    expect(calls.filter((c) => c.url.endsWith('/api/auth/token'))).toHaveLength(1);
    expect(calls[1]!.url).toBe('http://t1.example/api/days?from=2026-11-09&to=2026-11-09');
    expect(calls[1]!.init?.headers?.['authorization']).toBe('Bearer sat_A');
  });

  it('token 剩余不足 5 分钟时重新换取', async () => {
    let now = Date.now();
    const { fetch, calls } = fakeFetch((url) => {
      if (url.endsWith('/api/auth/token')) {
        const n = calls.filter((c) => c.url.endsWith('/api/auth/token')).length;
        // 第一次给一个只剩 4 分钟的 token
        return json(200, { token: `sat_${n}`, expiresAt: now + (n === 1 ? 4 * 60_000 : HOUR), user: { username: 'a', role: 'owner' } });
      }
      return json(200, []);
    });
    const client = new AgendaClient(testConfig({ baseUrl: 'http://t2.example' }), fetch);
    await client.get('/api/days?from=2026-11-09&to=2026-11-09');
    now += 60_000;
    await client.get('/api/days?from=2026-11-10&to=2026-11-10');
    expect(calls.filter((c) => c.url.endsWith('/api/auth/token'))).toHaveLength(2);
  });

  it('401 时清 token 重登并重试一次', async () => {
    let tokenCalls = 0;
    let data401 = 0;
    const { fetch } = fakeFetch((url) => {
      if (url.endsWith('/api/auth/token')) {
        tokenCalls += 1;
        return json(200, { token: `sat_${tokenCalls}`, expiresAt: Date.now() + HOUR, user: { username: 'a', role: 'owner' } });
      }
      data401 += 1;
      return data401 === 1
        ? json(401, { error: { code: 'Unauthorized', message: '会话不存在' } })
        : json(200, []);
    });
    const client = new AgendaClient(testConfig({ baseUrl: 'http://t3.example' }), fetch);
    await client.get('/api/days?from=2026-11-09&to=2026-11-09');
    expect(tokenCalls).toBe(2); // 初次 + 401 后刷新
  });

  it('重试后仍 401 时抛 AgendaError，只重试一次', async () => {
    const always401 = fakeFetch((url) =>
      url.endsWith('/api/auth/token')
        ? json(200, { token: 'sat_X', expiresAt: Date.now() + HOUR, user: { username: 'a', role: 'owner' } })
        : json(401, { error: { code: 'Unauthorized', message: '会话不存在' } }),
    );
    const client2 = new AgendaClient(testConfig({ baseUrl: 'http://t4.example' }), always401.fetch);
    await expect(client2.get('/api/days?from=2026-11-09&to=2026-11-09')).rejects.toThrowError(AgendaError);
    // 初次 + 重试一次 = 2 次数据请求
    expect(always401.calls.filter((c) => !c.url.endsWith('/api/auth/token'))).toHaveLength(2);
  });

  it('429 直接抛错并带 retryAfterSec，不自动重试', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith('/api/auth/token')
        ? json(200, { token: 'sat_A', expiresAt: Date.now() + HOUR, user: { username: 'a', role: 'owner' } })
        : json(429, { error: { code: 'TooManyAttempts', message: '尝试过多', details: { retryAfterSec: 300 } } }),
    );
    const client = new AgendaClient(testConfig({ baseUrl: 'http://t5.example' }), fetch);
    const err = await client.post('/api/ops', { ops: [] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgendaError);
    expect((err as AgendaError).code).toBe('TooManyAttempts');
    expect((err as Error).message).toContain('300');
    expect(calls.filter((c) => c.url.endsWith('/api/ops'))).toHaveLength(1);
  });

  it('baseUrl：凭证文件里的 AGENDA_BASE_URL 优先于 config', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith('/api/auth/token')
        ? json(200, { token: 'sat_A', expiresAt: Date.now() + HOUR, user: { username: 'a', role: 'owner' } })
        : json(200, []),
    );
    const client = new AgendaClient(testConfig({ baseUrl: 'http://t6.example', credentialsFile: tmpCreds('http://cred.example') }), fetch);
    expect(client.baseUrl).toBe('http://cred.example');
    await client.get('/api/health');
    expect(calls[0]!.url).toBe('http://cred.example/api/auth/token');
  });

  it('并发调用共享同一次换 token 请求', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith('/api/auth/token')
        ? json(200, { token: 'sat_A', expiresAt: Date.now() + HOUR, user: { username: 'a', role: 'owner' } })
        : json(200, []),
    );
    const client = new AgendaClient(testConfig({ baseUrl: 'http://t7.example' }), fetch);
    await Promise.all([client.get('/api/projects'), client.get('/api/changes?limit=5')]);
    expect(calls.filter((c) => c.url.endsWith('/api/auth/token'))).toHaveLength(1);
  });
});
