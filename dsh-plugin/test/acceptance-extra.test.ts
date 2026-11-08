/**
 * Phase 5 验收补刀（docs/10 §Phase 5）：
 * - credentials 忽略进程环境变量（USERNAME/PASSWORD/AGENDA_BASE_URL 只认文件）
 * - 缺 USERNAME 的错误信息含文件路径与变量名，不含密码值
 * - tsdown 构建产物可被 node import（插件入口 + 服务端模块；client bundle 为浏览器
 *   产物，断言存在且为 ESM，node 下仅因浏览器全局缺失而不可 import——预期行为）
 */

import { existsSync, statSync, writeFileSync, chmodSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { loadCredentials } from '../src/credentials.js';

const PLUGIN = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

function tmpEnv(content: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-acc5-'));
  const file = path.join(dir, '.env');
  writeFileSync(file, content);
  chmodSync(file, 0o600);
  return file;
}

describe('credentials 忽略进程环境（docs/08 §3）', () => {
  const saved = {
    USERNAME: process.env['USERNAME'],
    PASSWORD: process.env['PASSWORD'],
    AGENDA_BASE_URL: process.env['AGENDA_BASE_URL'],
  };
  afterAll(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('process.env 的 USERNAME/PASSWORD/AGENDA_BASE_URL 全部不生效，只认文件', () => {
    process.env['USERNAME'] = 'env-hacker';
    process.env['PASSWORD'] = 'env-pw-never-used';
    process.env['AGENDA_BASE_URL'] = 'http://env.example:9';
    const file = tmpEnv('USERNAME=fileuser\nPASSWORD=filepw\n');
    const creds = loadCredentials(file);
    expect(creds.username).toBe('fileuser');
    expect(creds.password).toBe('filepw');
    expect(creds.baseUrl).toBeUndefined(); // 文件没有 AGENDA_BASE_URL → 不取进程 env
    // 文件里的 baseUrl 覆盖一切
    const file2 = tmpEnv('USERNAME=a\nPASSWORD=b\nAGENDA_BASE_URL=http://file.example\n');
    expect(loadCredentials(file2).baseUrl).toBe('http://file.example');
  });

  it('缺 USERNAME 时错误信息含路径与变量名、不含密码值', () => {
    const file = tmpEnv('PASSWORD=s3cr3t-pw-value\n');
    let msg = '';
    try {
      loadCredentials(file);
      expect.unreachable();
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain(file);
    expect(msg).toContain('USERNAME');
    expect(msg).not.toContain('s3cr3t-pw-value');
  });
});

describe('tsdown 构建产物可被 node import（docs/10 §Phase 5 验收 3 前置）', () => {
  it('lib/index.js：插件入口 import 成功，导出 name/inject/apply 与关键符号', async () => {
    const entry = path.join(PLUGIN, 'lib', 'index.js');
    expect(existsSync(entry), `先运行 pnpm --filter dsh-plugin build 生成 ${entry}`).toBe(true);
    const mod = (await import(pathToFileURL(entry).href)) as Record<string, unknown>;
    expect(mod['name']).toBe('serai-agenda');
    expect(mod['inject']).toEqual(['tools', 'systemPrompt']);
    expect(typeof mod['apply']).toBe('function');
    for (const sym of ['AgendaClient', 'AgendaError', 'loadCredentials', 'parseDotEnv', 'Config']) {
      expect(mod[sym], `入口应再导出 ${sym}`).toBeTruthy();
    }
  });

  it('lib/credentials.js 与 lib/agenda-client.js：服务端模块可独立 import 并执行', async () => {
    const cred = (await import(pathToFileURL(path.join(PLUGIN, 'lib', 'credentials.js')).href)) as {
      parseDotEnv: (s: string) => Record<string, string>;
    };
    expect(cred.parseDotEnv('# c\nA="1"').A).toBe('1');
    const ac = (await import(pathToFileURL(path.join(PLUGIN, 'lib', 'agenda-client.js')).href)) as Record<string, unknown>;
    expect(typeof ac['AgendaClient']).toBe('function');
    expect(typeof ac['AgendaError']).toBe('function');
  });

  it('lib/client.js：浏览器注入 bundle 存在、非空、含面板关键接线；node 下 import 只应因浏览器全局失败', async () => {
    const client = path.join(PLUGIN, 'lib', 'client.js');
    expect(existsSync(client)).toBe(true);
    expect(statSync(client).size).toBeGreaterThan(100);
    const src = (await import('node:fs')).readFileSync(client, 'utf8');
    // tsdown 输出自包含 bundle（dsh client 注入管线消费，非 node 模块）：
    // 钉死侧栏 tab 注册与反代前缀接线存在，改名重构后不丢
    expect(src).toContain('sidebar.right.pane.tab');
    expect(src).toContain('/plugins/serai-agenda/app');
    expect(src).toContain('embed=1');
    await expect(import(pathToFileURL(client).href)).rejects.toThrow(/window|document|navigator|self/);
  });

  it('package.json exports 与产物路径自洽（client.ts→agenda-client.ts 改名后无悬空引用）', async () => {
    const pkg = JSON.parse((await import('node:fs')).readFileSync(path.join(PLUGIN, 'package.json'), 'utf8')) as {
      main: string;
      types: string;
      exports: Record<string, { types?: string; default?: string } | undefined>;
    };
    const root = pkg.exports['.'] ?? {};
    const client = pkg.exports['./client'] ?? {};
    for (const [spec, target] of [
      ['main', pkg.main],
      ['types', pkg.types],
      ['exports[.]', root.default ?? ''],
      ['exports[.]types', root.types ?? ''],
      ['exports[./client]', client.default ?? ''],
      ['exports[./client].types', client.types ?? ''],
    ] as const) {
      if (target === '') continue;
      expect(existsSync(path.join(PLUGIN, target)), `${spec} → ${target} 不存在`).toBe(true);
    }
  });
});
