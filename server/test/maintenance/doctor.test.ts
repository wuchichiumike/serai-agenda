/**
 * Phase 6：agenda doctor 九项检查（docs/09 §5）。
 * fetch/exec 注入假实现，数据目录用真实临时库（迁移后的 agenda.db）。
 * 覆盖：全 ✓ 场景、外部依赖未安装（✗+提示）、.env 权限/忽略、schema 落后、
 * 备份缺失、HOST 警告、token 401、tailscale 映射+PUBLIC_ORIGINS、LLM 200/非2xx。
 */

import { chmodSync, existsSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { Config } from '../../src/config.js';
import { openDb } from '../../src/db/open.js';
import { runMigrations } from '../../src/db/migrate.js';
import { backupNow } from '../../src/maintenance/backup.js';
import { runDoctor, type CmdResult, type DoctorReport } from '../../src/maintenance/doctor.js';
import { testConfig, T0 } from '../util.js';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

type FakeRes = { status: number; body?: unknown; headers?: Record<string, string> };
type FetchImpl = (url: string, init?: RequestInit) => FakeRes | 'throw';

function mkFetch(impl: FetchImpl) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const r = impl(String(input), init);
    if (r === 'throw') throw new TypeError('fetch failed');
    const nullBody = r.status === 204 || r.status === 205 || r.status === 304;
    return new Response(nullBody ? null : JSON.stringify(r.body ?? {}), {
      status: r.status,
      headers: { 'content-type': 'application/json', ...(r.headers ?? {}) },
    });
  });
}

const ok = (body?: unknown, headers?: Record<string, string>): FakeRes => ({ status: 200, body, headers });

type ExecImpl = (file: string, args: string[]) => CmdResult;
function mkExec(impl: ExecImpl) {
  return vi.fn(async (file: string, args: string[]): Promise<CmdResult> => impl(file, args));
}

/** 默认环境：cloudflare 模式、全部依赖健康 */
function healthyExec(): ExecImpl {
  return (file, _args) => {
    if (file === 'git') return { code: 0, stdout: '', stderr: '' };
    if (file === 'launchctl') return { code: 0, stdout: 'state = running\n', stderr: '' };
    return { code: 127, stdout: '', stderr: 'not found' };
  };
}
function healthyFetch(): FetchImpl {
  return (url) => {
    if (url.includes('/api/health')) return ok({ ok: true, version: '0.0.0-test' }, { 'cf-ray': 'abc123' });
    if (url.includes('/api/auth/token')) return ok({ token: 'sat_test' });
    if (url.includes('/api/auth/logout')) return { status: 204 };
    return { status: 500 };
  };
}

function setup(over: {
  config?: (c: Config) => Config;
  exec?: ExecImpl;
  fetchImpl?: FetchImpl;
  envMode?: number;
  envBadLines?: number[];
  noEnvFile?: boolean;
  noDb?: boolean;
  noBackup?: boolean;
} = {}): {
  deps: Parameters<typeof runDoctor>[0];
  lines: string[];
  dataDir: string;
  envFile: string;
  fetchFn: ReturnType<typeof mkFetch>;
} {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'serai-doctor-'));
  if (!over.noDb) {
    const db = openDb(path.join(dataDir, 'agenda.db'));
    runMigrations(db, MIGRATIONS);
    if (!over.noBackup) {
      const f = backupNow(db, dataDir, 'daily', T0);
      utimesSync(f, T0 / 1000, T0 / 1000);
    }
    db.close();
  }
  const envFile = path.join(dataDir, 'repo.env');
  writeFileSync(envFile, 'USERNAME=testuser\nPASSWORD=testpassword123\n');
  chmodSync(envFile, over.envMode ?? 0o600);

  let config = testConfig(dataDir);
  if (over.config) config = over.config(config);
  const lines: string[] = [];
  const fetchFn = mkFetch(over.fetchImpl ?? healthyFetch());
  const deps: Parameters<typeof runDoctor>[0] = {
    config,
    envFile: over.noEnvFile ? null : envFile,
    envBadLines: over.envBadLines,
    repoRoot: dataDir,
    migrationsDir: MIGRATIONS,
    uid: 501,
    now: () => T0,
    fetchFn: fetchFn as unknown as typeof fetch,
    exec: mkExec(over.exec ?? healthyExec()),
    out: (s) => lines.push(s),
  };
  return { deps, lines, dataDir, envFile, fetchFn };
}

async function run(setupRet: ReturnType<typeof setup>): Promise<DoctorReport> {
  const report = await runDoctor(setupRet.deps);
  return report;
}

const byN = (r: DoctorReport, n: number) => r.checks.find((c) => c.n === n);

describe('doctor · docs/09 §5 九项', () => {
  it('全健康：无失败项，退出码 0，逐行输出 ✓', async () => {
    const s = setup();
    const r = await run(s);
    expect(r.exitCode).toBe(0);
    expect(byN(r, 1)?.mark).toBe('ok');
    expect(byN(r, 2)?.detail).toContain('schema_version=10 最新');
    expect(byN(r, 3)?.mark).toBe('ok');
    expect(byN(r, 4)?.detail).toContain('cf-ray');
    expect(byN(r, 5)?.mark).toBe('skip'); // ACCESS_MODE=cloudflare
    expect(byN(r, 6)?.detail).toContain('26h 内');
    expect(byN(r, 7)?.mark).toBe('ok');
    expect(byN(r, 8)?.mark).toBe('ok');
    expect(byN(r, 9)?.mark).toBe('skip'); // LLM 未配置
    expect(s.lines[0]).toMatch(/^✓ 1 ·/);
  });

  it('第 8 项：token 请求带 client=doctor，logout 用 Bearer；输出不含 token 值', async () => {
    const s = setup();
    const r = await run(s);
    const calls = s.fetchFn.mock.calls.map((c) => ({ url: String(c[0]), init: c[1] as RequestInit | undefined }));
    const tokenCall = calls.find((c) => c.url.includes('/api/auth/token'))!;
    expect(JSON.parse(String(tokenCall.init?.body))).toMatchObject({ client: 'doctor' });
    const logoutCall = calls.find((c) => c.url.includes('/api/auth/logout'))!;
    expect((logoutCall.init?.headers as Record<string, string>).authorization).toBe('Bearer sat_test');
    const all = s.lines.join('\n');
    expect(all).not.toContain('sat_test');
    expect(all).not.toContain('testpassword123');
    expect(r.exitCode).toBe(0);
  });

  it('外部依赖未安装：tunnel 未运行 + 公网不可达 + tailscale 缺失 → 4/5 ✗ 且带修复提示', async () => {
    const s = setup({
      config: (c) => ({ ...c, accessMode: 'both', publicOrigins: [new URL('https://agenda.serainetwork.com')] }),
      exec: (file) => {
        if (file === 'git') return { code: 0, stdout: '', stderr: '' };
        return { code: 127, stdout: '', stderr: 'not found' };
      },
      fetchImpl: (url) => {
        if (url.includes('127.0.0.1')) {
          if (url.includes('/api/health')) return ok({ ok: true });
          if (url.includes('/api/auth/token')) return ok({ token: 't' });
          if (url.includes('/api/auth/logout')) return { status: 204 };
        }
        return 'throw'; // 公网不可达
      },
    });
    const r = await run(s);
    expect(r.exitCode).toBe(1);
    expect(byN(r, 4)?.mark).toBe('fail');
    expect(byN(r, 4)?.hint).toContain('deploy/install.sh');
    expect(byN(r, 5)?.mark).toBe('fail');
    expect(byN(r, 5)?.detail).toContain('未安装');
    expect(byN(r, 5)?.hint).toContain('tailscale serve');
    expect(byN(r, 3)?.mark).toBe('ok');
  });

  it('.env 权限过宽 → 1 ✗ 提示 chmod 600', async () => {
    const s = setup({ envMode: 0o644 });
    const r = await run(s);
    expect(byN(r, 1)?.mark).toBe('fail');
    expect(byN(r, 1)?.hint).toContain('chmod 600');
  });

  it('.env 未被 git 忽略 → 1 ✗；.env 缺失 → 1 ✗', async () => {
    const s1 = setup({
      exec: (file) => (file === 'git' ? { code: 1, stdout: '', stderr: '' } : healthyExec()(file, [])),
    });
    expect(byN(await run(s1), 1)?.mark).toBe('fail');
    const s2 = setup({ noEnvFile: true });
    const r2 = await run(s2);
    expect(byN(r2, 1)?.detail).toContain('找不到 .env');
  });

  it('schema 落后（有待执行迁移）→ 2 ✗；库缺失 → 2 ✗', async () => {
    const s = setup();
    const db = openDb(path.join(s.dataDir, 'agenda.db'));
    db.prepare("UPDATE meta SET value='1' WHERE key='schema_version'").run();
    db.close();
    expect(byN(await run(s), 2)?.detail).toContain('待执行迁移');

    const s2 = setup({ noDb: true });
    expect(byN(await run(s2), 2)?.mark).toBe('fail');
  });

  it('无 daily 备份 / 备份超 26h → 6 ✗', async () => {
    const s1 = setup({ noBackup: true });
    expect(byN(await run(s1), 6)?.mark).toBe('fail');
    const s2 = setup();
    const dir = path.join(s2.dataDir, 'backups');
    for (const f of readdirSync(dir)) {
      const old = (T0 - 27 * 3600_000) / 1000;
      utimesSync(path.join(dir, f), old, old);
    }
    expect(byN(await run(s2), 6)?.detail).toContain('超过 26 小时');
  });

  it('HOST 非 loopback → 7 ⚠ 警告（不算失败）', async () => {
    const s = setup({ config: (c) => ({ ...c, host: '0.0.0.0' }) });
    const r = await run(s);
    expect(byN(r, 7)?.mark).toBe('warn');
    expect(r.exitCode).toBe(0);
  });

  it('tailscale 模式：serve 映射 + ts.net 在 PUBLIC_ORIGINS → 5 ✓；缺映射 → ✗ 带 serve 命令提示', async () => {
    const ts = (file: string, args: string[]): CmdResult => {
      if (file === 'git') return { code: 0, stdout: '', stderr: '' };
      if (file === 'tailscale' && args[0] === 'serve')
        return { code: 0, stdout: JSON.stringify({ TCP: { '443': { Target: 'http://127.0.0.1:8080' } } }), stderr: '' };
      if (file === 'tailscale')
        return { code: 0, stdout: JSON.stringify({ DNSName: 'caelum.taila9ec07.ts.net.' }), stderr: '' };
      return { code: 127, stdout: '', stderr: '' };
    };
    const withOrigin = setup({
      config: (c) => ({
        ...c,
        accessMode: 'tailscale',
        publicOrigins: [new URL('https://caelum.taila9ec07.ts.net')],
      }),
      exec: ts,
    });
    const r1 = await run(withOrigin);
    expect(byN(r1, 5)?.mark).toBe('ok');
    expect(byN(r1, 4)?.mark).toBe('skip');

    const noOrigin = setup({ config: (c) => ({ ...c, accessMode: 'tailscale' }), exec: ts });
    const r2 = await run(noOrigin);
    expect(byN(r2, 5)?.mark).toBe('fail');
    expect(byN(r2, 5)?.detail).toContain('不在 PUBLIC_ORIGINS');
  });

  it('LLM 连通：200 → ✓（含状态码与耗时，不含 key）；500 → ✗；请求 max_tokens=64', async () => {
    const llm = { baseUrl: 'https://llm.test/v1', apiKey: 'sk-secret-KEY', model: 'm1', timeoutMs: 60000 };
    const s = setup({
      config: (c) => ({ ...c, llm }),
      fetchImpl: (url, init) => {
        const base = healthyFetch()(url, init);
        if (url.includes('/chat/completions')) return ok({ choices: [] });
        return base;
      },
    });
    const r = await run(s);
    expect(byN(r, 9)?.mark).toBe('ok');
    expect(byN(r, 9)?.detail).toContain('HTTP 200');
    expect(byN(r, 9)?.detail).toMatch(/\d+ms/);
    expect(s.lines.join('\n')).not.toContain('sk-secret-KEY');
    const llmCall = s.fetchFn.mock.calls.find((c) => String(c[0]).includes('/chat/completions'))!;
    expect(JSON.parse(String((llmCall[1] as RequestInit).body))).toMatchObject({ max_tokens: 64, stream: false });
    expect((llmCall[1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer sk-secret-KEY' });

    const s2 = setup({
      config: (c) => ({ ...c, llm }),
      fetchImpl: (url, init) => (url.includes('/chat/completions') ? { status: 401 } : healthyFetch()(url, init)),
    });
    const r2 = await run(s2);
    expect(byN(r2, 9)?.mark).toBe('fail');
    expect(byN(r2, 9)?.detail).toContain('HTTP 401');
    expect(r2.exitCode).toBe(1);
  });

  it('token 换取 401 → 8 ✗ 带 .env/kickstart 提示', async () => {
    const s = setup({
      fetchImpl: (url, init) => (url.includes('/api/auth/token') ? { status: 401 } : healthyFetch()(url, init)),
    });
    const r = await run(s);
    expect(byN(r, 8)?.mark).toBe('fail');
    expect(byN(r, 8)?.hint).toContain('kickstart');
  });

  it('本机服务未运行：3 ✗ 提示 bootstrap；8 联动跳过并提示', async () => {
    const s = setup({
      fetchImpl: (url, init) => (url.includes('127.0.0.1') ? 'throw' : healthyFetch()(url, init)),
    });
    const r = await run(s);
    expect(byN(r, 3)?.mark).toBe('fail');
    expect(byN(r, 3)?.hint).toContain('bootstrap');
    expect(byN(r, 8)?.mark).toBe('fail');
    expect(byN(r, 8)?.detail).toContain('跳过');
    expect(existsSync(s.dataDir)).toBe(true);
  });
});

describe('doctor · G2（P2-1 坏行与 check-env 等价 / P2-2 权限文案与实况一致）', () => {
  it('P2-1：必填齐全但有格式坏行 → 1 ✗，detail 同时给出两种结果，hint 指向 check-env', async () => {
    const s = setup({ envBadLines: [2, 4] });
    const r = await run(s);
    const c1 = byN(r, 1);
    expect(c1?.mark).toBe('fail');
    expect(c1?.detail).toContain('必填齐全');
    expect(c1?.detail).toContain('第 2, 4 行不是 KEY=VALUE');
    expect(c1?.hint).toContain('check-env');
    expect(r.exitCode).toBe(1);
  });

  it('P2-1：健康环境 → 1 ✓，语法结果（格式正确）与必填结果并列', async () => {
    const s = setup();
    const r = await run(s);
    expect(byN(r, 1)?.mark).toBe('ok');
    expect(byN(r, 1)?.detail).toContain('格式正确');
  });

  it('P2-1：诊断输出只报行号，绝不回显 .env 原始行内容', async () => {
    const s = setup({ envBadLines: [2] });
    const r = await run(s);
    const all = s.lines.join('\n');
    expect(all).toContain('第 2 行');
    expect(all).not.toContain('testpassword123');
    expect(byN(r, 1)?.mark).toBe('fail');
  });

  it('P2-2：0400/0600/0700 通过且文案显示实际权限，不再硬编码「权限 600」', async () => {
    for (const [mode, octal] of [
      [0o400, '400'],
      [0o600, '600'],
      [0o700, '700'],
    ] as const) {
      const s = setup({ envMode: mode });
      const r = await run(s);
      const c1 = byN(r, 1);
      expect(c1?.mark, `mode ${octal}`).toBe('ok');
      expect(c1?.detail, `mode ${octal}`).toContain(`权限 ${octal}`);
      expect(c1?.detail, `mode ${octal}`).toContain('无组/其他位');
      if (octal !== '600') {
        expect(c1?.detail, `mode ${octal} 不应显示 600`).not.toContain('权限 600');
      }
    }
  });

  it('P2-2：0644 失败文案含实际八进制权限与 chmod 600 提示', async () => {
    const s = setup({ envMode: 0o644 });
    const r = await run(s);
    expect(byN(r, 1)?.mark).toBe('fail');
    expect(byN(r, 1)?.detail).toContain('权限 644 过宽');
    expect(byN(r, 1)?.hint).toContain('chmod 600');
  });
});
