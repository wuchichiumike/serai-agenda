#!/usr/bin/env node
/**
 * agenda CLI（docs/05 cli.ts）。`pnpm agenda <cmd>`。
 * Phase 2 实现：check-env / backup / sessions / export；Phase 6：doctor。
 * 输出绝不包含任何凭据值；.env 诊断只报行号，绝不回显原始行内容。
 */

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { openDb } from './db/open.js';
import { runMigrations } from './db/migrate.js';
import { listSessions, deleteSession } from './auth/sessions.js';
import { backupNow } from './maintenance/backup.js';
import { envPermCheck, formatBadLines, runDoctor } from './maintenance/doctor.js';
import { exportAll } from './routes/export.js';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');

/** CLI 直接写 stdout/stderr（不经 console，便于测试捕获与管道使用） */
function outLine(s: string): void {
  process.stdout.write(`${s}\n`);
}
function errLine(s: string): void {
  process.stderr.write(`${s}\n`);
}

const ENV_KEYS = [
  'HOST',
  'PORT',
  'DATA_DIR',
  'TZ_NAME',
  'ACCESS_MODE',
  'PUBLIC_ORIGINS',
  'USERNAME',
  'PASSWORD',
  'AGENT_USERNAME',
  'AGENT_PASSWORD',
  'SESSION_TTL_DAYS',
  'TOKEN_TTL_HOURS',
  'COOKIE_SECURE',
  'LLM_BASE_URL',
  'LLM_API_KEY',
  'LLM_MODEL',
  'LLM_TIMEOUT_MS',
  'BACKUP_KEEP_DAYS',
  'LOG_LEVEL',
  'ALLOW_PUBLIC_BIND',
] as const;

const REQUIRED_KEYS = ['USERNAME', 'PASSWORD'] as const;

type ParsedEnv = { values: Record<string, string>; badLines: number[] };

/** 标准 dotenv：KEY=VALUE，# 注释；支持引号包裹的值。不打印任何值。 */
function parseDotenv(text: string): ParsedEnv {
  const values: Record<string, string> = {};
  const badLines: number[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const t = line.trim();
    if (t === '' || t.startsWith('#')) return;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(t);
    if (!m) {
      badLines.push(i + 1);
      return;
    }
    let v = m[2]!.trim();
    if (
      (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
      (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
    ) {
      v = v.slice(1, -1);
    }
    values[m[1]!] = v;
  });
  return { values, badLines };
}

function envFileCandidates(): string[] {
  const out: string[] = [];
  if (process.env['ENV_FILE']) out.push(process.env['ENV_FILE']);
  out.push(path.join(REPO_ROOT, '.env'));
  out.push(path.join(process.cwd(), '.env'));
  return [...new Set(out)];
}

/**
 * 读取 .env（进程环境优先，已存在的不覆盖，与 node --env-file 一致）。
 * P2-1：不再丢弃 badLines——doctor 与 check-env 必须看到同一份语法诊断。
 * 文件不存在时 badLines = []。
 */
function loadEnvForCli(): { env: NodeJS.ProcessEnv; file: string | null; badLines: number[] } {
  for (const file of envFileCandidates()) {
    if (!existsSync(file)) continue;
    const { values, badLines } = parseDotenv(readFileSync(file, 'utf8'));
    return { env: { ...values, ...process.env }, file, badLines };
  }
  return { env: { ...process.env }, file: null, badLines: [] };
}

function cmdCheckEnv(): number {
  // 复用 loadEnvForCli 的解析结果（只解析一次，坏行信息与 doctor 同源）
  const { env, file, badLines } = loadEnvForCli();
  if (!file) {
    errLine('✗ 找不到 .env（已尝试 ENV_FILE、仓库根、当前目录）');
    return 1;
  }
  if (badLines.length > 0) {
    // 只输出行号：绝不回显原始行
    errLine(`✗ .env 格式错误：${formatBadLines(badLines)}（只报行号，不回显内容）`);
    return 1;
  }
  let failed = false;
  for (const key of ENV_KEYS) {
    const v = env[key];
    const set = v !== undefined && v !== '';
    if (set) {
      outLine(`${key}=<set>`);
    } else if ((REQUIRED_KEYS as readonly string[]).includes(key)) {
      failed = true;
      outLine(`${key}=<missing>`);
    } else {
      // 可选项未填 = 使用内置默认值
      outLine(`${key}=<default>`);
    }
  }
  try {
    loadConfig(env);
  } catch (e) {
    failed = true;
    // loadConfig 的错误信息只含变量名，不含值
    errLine(`✗ ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const st = statSync(file);
    // P2-2：与 doctor 共用 envPermCheck 口径（mode & 0o077 === 0 通过），文案带实际 octal
    const perm = envPermCheck(st.mode);
    if (!perm.ok) {
      errLine(`✗ ${file} ${perm.text}；修复：${perm.hint ?? 'chmod 600'}`);
      failed = true;
    }
  } catch {
    /* 文件位置由调用方决定，权限检查尽力而为 */
  }
  return failed ? 1 : 0;
}

function openConfiguredDb(): { db: ReturnType<typeof openDb>; dataDir: string; migrationsDir: string } {
  const { env } = loadEnvForCli();
  const config = loadConfig(env);
  const db = openDb(path.join(config.dataDir, 'agenda.db'));
  const migrationsDir = path.resolve(REPO_ROOT, 'server', 'migrations');
  runMigrations(db, migrationsDir);
  return { db, dataDir: config.dataDir, migrationsDir };
}

function cmdBackup(): number {
  const { db, dataDir } = openConfiguredDb();
  const file = backupNow(db, dataDir, 'manual');
  outLine(file);
  db.close();
  return 0;
}

function cmdSessions(args: string[]): number {
  const { db } = openConfiguredDb();
  const now = Date.now();
  const revokeIdx = args.indexOf('--revoke');
  if (revokeIdx >= 0) {
    const id = args[revokeIdx + 1];
    if (!id) {
      errLine('用法: agenda sessions --revoke <id> | --revoke-all');
      db.close();
      return 1;
    }
    deleteSession(db, id);
    outLine(`已吊销会话 ${id}`);
    db.close();
    return 0;
  }
  if (args.includes('--revoke-all')) {
    const r = db.prepare('DELETE FROM sessions').run();
    outLine(`已吊销 ${r.changes} 个会话`);
    db.close();
    return 0;
  }
  const fmt = (ms: number) => new Date(ms).toISOString();
  const rows = listSessions(db, { now: () => now });
  if (rows.length === 0) {
    outLine('（没有未过期的会话）');
  }
  for (const s of rows) {
    outLine(
      `${s.id}  ${s.kind.padEnd(6)} ${s.client ?? '-'}  lastSeen=${fmt(s.lastSeen)}  expires=${fmt(s.expiresAt)}  ip=${s.ip ?? '-'}`,
    );
  }
  db.close();
  return 0;
}

function cmdExport(args: string[]): number {
  const file = args[0];
  if (!file) {
    errLine('用法: agenda export <file>');
    return 1;
  }
  const { db } = openConfiguredDb();
  const payload = exportAll(db, Date.now());
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  outLine(`已导出 ${file}`);
  db.close();
  return 0;
}

async function cmdDoctor(): Promise<number> {
  // P2-1：坏行信息必须随 env 一起交给 runDoctor，第 1 项才能与 check-env 等价
  const { env, file, badLines } = loadEnvForCli();
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig(env);
  } catch (e) {
    // 只输出变量名与提示，不含值；坏行只报行号
    errLine(`✗ 1 · .env：${e instanceof Error ? e.message : String(e)}`);
    if (badLines.length > 0) errLine(`    格式错误：${formatBadLines(badLines)}（只报行号，不回显内容）`);
    errLine('    → 提示：先运行 pnpm agenda check-env 修正配置');
    return 1;
  }
  const report = await runDoctor({
    config,
    envFile: file,
    repoRoot: REPO_ROOT,
    migrationsDir: path.resolve(REPO_ROOT, 'server', 'migrations'),
    uid: process.getuid?.() ?? 0,
    envBadLines: badLines,
  });
  return report.exitCode;
}

function usage(): number {
  errLine(
    [
      '用法: agenda <command>',
      '',
      '  check-env          校验 .env 格式和必填项（只输出 KEY=<set>/<missing>，不打印值）',
      '  backup             手动备份，打印备份文件路径',
      '  sessions           列出未过期会话',
      '  sessions --revoke <id> | --revoke-all   吊销会话',
      '  export <file>      导出全部业务表为 JSON',
      '  doctor             九项自检（docs/09 §5）：✓/✗ + 修复提示，有失败项时退出码 1',
    ].join('\n'),
  );
  return 1;
}

export function run(argv: string[]): number {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'check-env':
      return cmdCheckEnv();
    case 'backup':
      return cmdBackup();
    case 'sessions':
      return cmdSessions(rest);
    case 'export':
      return cmdExport(rest);
    case 'doctor':
      return usage(); // doctor 是异步命令，走 runAsync
    default:
      return usage();
  }
}

/** 异步入口：doctor（网络/子进程检查）走这里，其余命令委托给同步 run() */
export async function runAsync(argv: string[]): Promise<number> {
  if (argv[0] === 'doctor') return cmdDoctor();
  return run(argv);
}

// 仅作为可执行入口时运行（测试可 import 而不触发）
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runAsync(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      errLine(`✗ ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    },
  );
}
