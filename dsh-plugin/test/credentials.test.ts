/**
 * credentials.ts 单测（docs/08 §3）。
 */

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadCredentials, parseDotEnv } from '../src/credentials.js';

function tmpEnv(content: string, mode = 0o600): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-cred-'));
  const file = path.join(dir, '.env');
  writeFileSync(file, content);
  chmodSync(file, mode);
  return file;
}

describe('parseDotEnv', () => {
  it('解析 KEY=VALUE、注释、引号、export 前缀', () => {
    const env = parseDotEnv(
      [
        '# comment',
        'USERNAME=alice',
        'PASSWORD="quoted value"',
        "export AGENDA_BASE_URL='http://127.0.0.1:9999'",
        'LLM_API_KEY=secret # trailing',
        '',
      ].join('\n'),
    );
    expect(env['USERNAME']).toBe('alice');
    expect(env['PASSWORD']).toBe('quoted value');
    expect(env['AGENDA_BASE_URL']).toBe('http://127.0.0.1:9999');
    expect(env['LLM_API_KEY']).toBe('secret');
  });
});

describe('loadCredentials', () => {
  it('读取 USERNAME/PASSWORD/AGENDA_BASE_URL，忽略其它键', () => {
    const file = tmpEnv(
      'USERNAME=alice\nPASSWORD=pw123\nAGENDA_BASE_URL=http://127.0.0.1:8080\nLLM_API_KEY=topsecret\n',
    );
    const creds = loadCredentials(file);
    expect(creds).toEqual({
      baseUrl: 'http://127.0.0.1:8080',
      username: 'alice',
      password: 'pw123',
    });
    expect(JSON.stringify(creds)).not.toContain('topsecret');
  });

  it('缺少密码时报错包含文件路径与变量名，不含密码内容', () => {
    const file = tmpEnv('USERNAME=alice\n');
    expect(() => loadCredentials(file)).toThrow(/PASSWORD/);
    try {
      loadCredentials(file);
      expect.unreachable();
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain(file);
      expect(msg).not.toContain('alice');
    }
  });

  it('文件不存在时报错给出路径', () => {
    expect(() => loadCredentials('/nonexistent/serai/.env')).toThrow(/不存在/);
  });

  it('权限宽于 600 时 console.warn 一次', () => {
    const file = tmpEnv('USERNAME=a\nPASSWORD=b\n', 0o644);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    loadCredentials(file);
    loadCredentials(file);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('展开 ~ 前缀路径', () => {
    const rel = path.join('.serai-agenda-test', '.env');
    const abs = path.join(os.homedir(), rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, 'USERNAME=a\nPASSWORD=b\n');
    chmodSync(abs, 0o600);
    try {
      const creds = loadCredentials(`~/${rel}`);
      expect(creds.username).toBe('a');
    } finally {
      rmSync(path.dirname(abs), { recursive: true, force: true });
    }
  });
});
