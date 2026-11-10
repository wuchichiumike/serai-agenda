/**
 * Phase 2 验收测试：maintenance（purge / scheduler）与 cli（check-env / backup / export）。
 */

import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, chmodSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { makeCtx, T0 } from '../util.js';
import { purgeOld } from '../../src/maintenance/purge.js';
import { startScheduler } from '../../src/maintenance/scheduler.js';
import { run as runCli, runAsync as runCliAsync } from '../../src/cli.js';

describe('purgeOld（docs/05 maintenance/purge.ts）', () => {
  it('清过期 sessions、24h 前 failures、30 天前软删项目、30 天前快照', () => {
    const t = makeCtx(T0);
    const db = t.db;
    const uid = (db.prepare("SELECT id FROM users WHERE role='owner'").get() as { id: string }).id;
    // 过期 session
    db.prepare(
      `INSERT INTO sessions(id, token_hash, user_id, kind, created_at, last_seen, expires_at)
       VALUES ('s-expired', 'h1', ?, 'cookie', ?, ?, ?)`,
    ).run(uid, T0 - 10 * 86400_000, T0 - 10 * 86400_000, T0 - 86400_000);
    db.prepare(
      `INSERT INTO sessions(id, token_hash, user_id, kind, created_at, last_seen, expires_at)
       VALUES ('s-alive', 'h2', ?, 'cookie', ?, ?, ?)`,
    ).run(uid, T0, T0, T0 + 86400_000);
    // 失败记录：一条 25h 前，一条 1h 前
    db.prepare('INSERT INTO login_failures(username, ip, at) VALUES (?,?,?)').run(
      'u',
      '1.1.1.1',
      T0 - 25 * 3600_000,
    );
    db.prepare('INSERT INTO login_failures(username, ip, at) VALUES (?,?,?)').run(
      'u',
      '1.1.1.1',
      T0 - 3600_000,
    );
    // 软删项目：31 天前（物理删，级联 items）与 10 天前（保留）
    db.prepare(
      `INSERT INTO projects(id, title, position, deleted_at, created_at, updated_at)
       VALUES ('p-old', 'x', 1, ?, ?, ?)`,
    ).run(T0 - 31 * 86400_000, T0 - 40 * 86400_000, T0);
    db.prepare(
      `INSERT INTO project_items(project_id, grp, idx, text, done, updated_at)
       VALUES ('p-old', 0, 0, 'a', 0, ?)`,
    ).run(T0);
    db.prepare(
      `INSERT INTO projects(id, title, position, deleted_at, created_at, updated_at)
       VALUES ('p-new', 'y', 2, ?, ?, ?)`,
    ).run(T0 - 10 * 86400_000, T0 - 10 * 86400_000, T0);
    // 旧 change 快照
    db.prepare(
      `INSERT INTO changes(id, at, updated_at, user_id, source, summary, ops, before, after_fp, scopes)
       VALUES ('c-old', ?, ?, ?, 'web', 's', '[]', '{"slots:2026-11-09/9":{"text":"a"}}', '{}', '[]')`,
    ).run(T0 - 31 * 86400_000, T0 - 31 * 86400_000, uid);

    const counts = purgeOld(db, t.clock);
    expect(counts.sessions).toBe(1);
    expect(counts.failures).toBe(1);
    expect(counts.projects).toBe(1);
    expect(counts.snapshots).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM project_items WHERE project_id='p-old'").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE id='p-new'").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT before FROM changes WHERE id='c-old'").get()).toEqual({ before: '{}' });
  });
});

describe('startScheduler（docs/05 maintenance/scheduler.ts）', () => {
  it('启动时若无当天 daily 备份则立刻备份；stop 可停', () => {
    const t = makeCtx(T0);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-sched-'));
    t.ctx.config.dataDir = dir;
    const stop = startScheduler(t.ctx);
    const backups = readdirSync(path.join(dir, 'backups'));
    expect(backups.filter((f) => f.endsWith('-daily.db'))).toHaveLength(1);
    expect(typeof stop).toBe('function');
    stop();
  });
});

describe('cli（docs/05 cli.ts）', () => {
  function fixtureEnv(extra: Record<string, string> = {}): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-cli-'));
    const lines = [
      '# fixture',
      `DATA_DIR=${dir}`,
      'USERNAME=TestUser',
      'PASSWORD=testpassword123',
      'COOKIE_SECURE=0',
      ...Object.entries(extra).map(([k, v]) => `${k}=${v}`),
    ];
    const file = path.join(dir, '.env');
    writeFileSync(file, lines.join('\n'), { mode: 0o600 });
    return file;
  }

  function capture(fn: () => number): { code: number; out: string; err: string } {
    const chunks: string[] = [];
    const errs: string[] = [];
    const o = process.stdout.write.bind(process.stdout);
    const e = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((s: string) => {
      chunks.push(String(s));
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((s: string) => {
      errs.push(String(s));
      return true;
    }) as typeof process.stderr.write;
    let code = 0;
    try {
      code = fn();
    } finally {
      process.stdout.write = o;
      process.stderr.write = e;
    }
    return { code, out: chunks.join(''), err: errs.join('') };
  }

  it('check-env：输出 KEY=<set>/<missing>，不含值；缺 PASSWORD 时退出码 1', () => {
    const saved = process.env['ENV_FILE'];
    const savedDir = process.env['DATA_DIR'];
    delete process.env['DATA_DIR'];
    const good = fixtureEnv();
    process.env['ENV_FILE'] = good;
    const r1 = capture(() => runCli(['check-env']));
    expect(r1.code).toBe(0);
    expect(r1.out).toContain('USERNAME=<set>');
    expect(r1.out).toContain('PASSWORD=<set>');
    expect(r1.out).toContain('LLM_API_KEY=<default>');
    expect(r1.out).not.toContain('testpassword123');

    const bad = fixtureEnv();
    const text = readFileSync(bad, 'utf8').replace('PASSWORD=testpassword123', '');
    writeFileSync(bad, text, { mode: 0o600 });
    process.env['ENV_FILE'] = bad;
    const r2 = capture(() => runCli(['check-env']));
    expect(r2.code).toBe(1);
    expect(r2.out).toContain('PASSWORD=<missing>');

    // 非法行
    const broken = path.join(path.dirname(good), 'broken.env');
    writeFileSync(broken, 'USERNAME=x\nthis is not valid\n', { mode: 0o600 });
    process.env['ENV_FILE'] = broken;
    const r3 = capture(() => runCli(['check-env']));
    expect(r3.code).toBe(1);
    expect(r3.err).toContain('第 2 行');
    if (saved === undefined) delete process.env['ENV_FILE'];
    else process.env['ENV_FILE'] = saved;
    if (savedDir !== undefined) process.env['DATA_DIR'] = savedDir;
  });

  it('backup 与 export 子命令', () => {
    const saved = process.env['ENV_FILE'];
    const savedDir = process.env['DATA_DIR'];
    delete process.env['DATA_DIR'];
    const file = fixtureEnv();
    process.env['ENV_FILE'] = file;
    const r = capture(() => runCli(['backup']));
    expect(r.code).toBe(0);
    const backupPath = r.out.trim().split('\n').pop() ?? '';
    expect(backupPath).toContain('agenda-');
    expect(backupPath.endsWith('-manual.db')).toBe(true);
    expect(existsSync(backupPath)).toBe(true);

    const outFile = path.join(path.dirname(file), `exp-${randomUUID().slice(0, 8)}.json`);
    const r2 = capture(() => runCli(['export', outFile]));
    expect(r2.code).toBe(0);
    const payload = JSON.parse(readFileSync(outFile, 'utf8')) as {
      exportedAt: number;
      tables: Record<string, unknown[]>;
    };
    expect(payload.tables['days']).toEqual([]);
    expect(payload.tables['users']).toBeUndefined();

    const r3 = capture(() => runCli(['sessions']));
    expect(r3.code).toBe(0);

    if (saved === undefined) delete process.env['ENV_FILE'];
    else process.env['ENV_FILE'] = saved;
    if (savedDir !== undefined) process.env['DATA_DIR'] = savedDir;
  });
});

describe('cli · G2（check-env/doctor 判定与文案一致）', () => {
  /** 指定内容与权限的 .env fixture，返回文件路径（所在临时目录可当 DATA_DIR） */
  function fixtureFile(content: string, mode: number): { dir: string; file: string } {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'serai-g2-'));
    const file = path.join(dir, '.env');
    writeFileSync(file, content);
    chmodSync(file, mode);
    return { dir, file };
  }

  function capture(fn: () => number): { code: number; out: string; err: string } {
    const chunks: string[] = [];
    const errs: string[] = [];
    const o = process.stdout.write.bind(process.stdout);
    const e = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((s: string) => {
      chunks.push(String(s));
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((s: string) => {
      errs.push(String(s));
      return true;
    }) as typeof process.stderr.write;
    let code = 0;
    try {
      code = fn();
    } finally {
      process.stdout.write = o;
      process.stderr.write = e;
    }
    return { code, out: chunks.join(''), err: errs.join('') };
  }

  async function captureAsync(fn: () => Promise<number>): Promise<{ code: number; out: string; err: string }> {
    const chunks: string[] = [];
    const errs: string[] = [];
    const o = process.stdout.write.bind(process.stdout);
    const e = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((s: string) => {
      chunks.push(String(s));
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((s: string) => {
      errs.push(String(s));
      return true;
    }) as typeof process.stderr.write;
    let code = 0;
    try {
      code = await fn();
    } finally {
      process.stdout.write = o;
      process.stderr.write = e;
    }
    return { code, out: chunks.join(''), err: errs.join('') };
  }

  /** 强制 CLI 相关进程环境为受控值（进程 env 优先于 .env 文件），返回还原函数 */
  function forceEnv(vars: Record<string, string>): () => void {
    const keys = Object.keys(vars);
    const saved = keys.map((k) => process.env[k]);
    keys.forEach((k) => {
      process.env[k] = vars[k];
    });
    return () => {
      keys.forEach((k, i) => {
        if (saved[i] === undefined) delete process.env[k];
        else process.env[k] = saved[i];
      });
    };
  }

  it('check-env 权限口径与 doctor 一致：0400/0700 通过；0644 失败且文案含实际权限与 chmod 600', () => {
    const strict = fixtureFile('USERNAME=testuser\nPASSWORD=testpassword123\n', 0o400);
    let restore = forceEnv({ ENV_FILE: strict.file, DATA_DIR: strict.dir, PORT: '39999' });
    const r1 = capture(() => runCli(['check-env']));
    expect(r1.code).toBe(0);
    restore();

    const strict700 = fixtureFile('USERNAME=testuser\nPASSWORD=testpassword123\n', 0o700);
    restore = forceEnv({ ENV_FILE: strict700.file, DATA_DIR: strict700.dir, PORT: '39999' });
    expect(capture(() => runCli(['check-env'])).code).toBe(0);
    restore();

    const wide = fixtureFile('USERNAME=testuser\nPASSWORD=testpassword123\n', 0o644);
    restore = forceEnv({ ENV_FILE: wide.file, DATA_DIR: wide.dir, PORT: '39999' });
    const r3 = capture(() => runCli(['check-env']));
    expect(r3.code).toBe(1);
    expect(r3.err).toContain('644');
    expect(r3.err).toContain('chmod 600');
    expect(r3.err).not.toContain('testpassword123');
    restore();
  });

  it('check-env 与 doctor 对同一坏行文件判定一致：都报 ✗ + 同一行号文案（e2e）', async () => {
    const fx = fixtureFile(
      [
        'USERNAME=testuser',
        'this is not valid',
        'PASSWORD=testpassword123',
        'ACCESS_MODE=tailscale',
        'PUBLIC_ORIGINS=',
        'LLM_BASE_URL=http://127.0.0.1:39998/v1',
        'LLM_API_KEY=sk-e2e-fake',
        'LLM_MODEL=m',
      ].join('\n'),
      0o600,
    );
    const restore = forceEnv({ ENV_FILE: fx.file, DATA_DIR: fx.dir, PORT: '39999' });
    try {
      const rc = capture(() => runCli(['check-env']));
      expect(rc.code).toBe(1);
      expect(rc.err).toContain('第 2 行不是 KEY=VALUE');

      const rd = await captureAsync(() => runCliAsync(['doctor']));
      expect(rd.code).toBe(1);
      const all = rd.out + rd.err;
      expect(all).toMatch(/^✗ 1 · .env/m);
      expect(all).toContain('第 2 行不是 KEY=VALUE');
      expect(all).toContain('必填齐全');
      // 只报行号：不泄露值与原始行
      expect(all).not.toContain('this is not valid');
      expect(all).not.toContain('testpassword123');
      expect(all).not.toContain('sk-e2e-fake');
    } finally {
      restore();
    }
  }, 30000);
});
