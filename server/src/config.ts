/**
 * 配置加载（docs/05 config.ts、docs/01 §4）。
 * 错误信息只写变量名，绝不包含值（01 §4 / D8）。
 */

import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  tzName: string;
  accessMode: 'cloudflare' | 'tailscale' | 'both';
  publicOrigins: URL[];
  owner: { username: string; password: string };
  agent: { username: string; password: string } | null;
  sessionTtlMs: number;
  tokenTtlMs: number;
  cookieSecure: boolean;
  llm: { baseUrl: string; apiKey: string; model: string; timeoutMs: number } | null;
  backupKeepDays: number;
  logLevel: string;
  version: string;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

const EnvSchema = z.object({
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  DATA_DIR: z.string().min(1).default('~/Library/Application Support/SerAI Agenda'),
  TZ_NAME: z.string().min(1).default('Asia/Shanghai'),
  ACCESS_MODE: z.enum(['cloudflare', 'tailscale', 'both']).default('cloudflare'),
  PUBLIC_ORIGINS: z.string().default('https://agenda.serainetwork.com'),
  USERNAME: z.string().min(1),
  PASSWORD: z.string().min(1),
  PASSWORD_MIN_LEN: z.enum(['7', '8']).default('8'),
  AGENT_USERNAME: z.string().default(''),
  AGENT_PASSWORD: z.string().default(''),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(24),
  COOKIE_SECURE: z
    .union([z.literal('0'), z.literal('1')])
    .default('1')
    .transform((v) => v === '1'),
  LLM_BASE_URL: z.string().default(''),
  LLM_API_KEY: z.string().default(''),
  LLM_MODEL: z.string().default(''),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  BACKUP_KEEP_DAYS: z.coerce.number().int().positive().default(14),
  LOG_LEVEL: z.string().default('info'),
  ALLOW_PUBLIC_BIND: z.string().default(''),
});

function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function readVersion(): string {
  try {
    const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url));
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const names = [
      ...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? ''))),
    ].filter(Boolean);
    throw new Error(`配置校验失败，检查这些环境变量：${names.join(', ')}`);
  }
  const e = parsed.data;

  // HOST：非 loopback 需要 ALLOW_PUBLIC_BIND=1
  if (!LOOPBACK.has(e.HOST) && env['ALLOW_PUBLIC_BIND'] !== '1') {
    throw new Error('HOST 不是 loopback；如需公网绑定请同时设置 ALLOW_PUBLIC_BIND=1');
  }

  // 用户名：trim + 小写；只读 USERNAME，绝不回退到 USER（05 config.ts）
  const username = e.USERNAME.trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(username)) {
    throw new Error('USERNAME 不合法：需匹配 ^[a-z0-9._-]{2,32}$（trim + 小写后）');
  }
  if (e.PASSWORD.length < Number(e.PASSWORD_MIN_LEN)) {
    throw new Error('PASSWORD 长度不足（检查 PASSWORD_MIN_LEN）');
  }

  const agentU = e.AGENT_USERNAME.trim().toLowerCase();
  const agentP = e.AGENT_PASSWORD;
  let agent: Config['agent'] = null;
  if (agentU !== '' || agentP !== '') {
    if (agentU === '' || agentP === '') {
      throw new Error('AGENT_USERNAME 与 AGENT_PASSWORD 必须同时填写或同时留空');
    }
    if (!/^[a-z0-9._-]{2,32}$/.test(agentU)) {
      throw new Error('AGENT_USERNAME 不合法：需匹配 ^[a-z0-9._-]{2,32}$');
    }
    if (agentP.length < 8) throw new Error('AGENT_PASSWORD 长度不足 8');
    if (agentU === username) throw new Error('AGENT_USERNAME 不能与 USERNAME 相同');
    agent = { username: agentU, password: agentP };
  }

  const publicOrigins: URL[] = [];
  for (const raw of e.PUBLIC_ORIGINS.split(',')) {
    const s = raw.trim();
    if (s === '') continue;
    try {
      publicOrigins.push(new URL(s));
    } catch {
      throw new Error(
        'PUBLIC_ORIGINS 含非法 URL 项（每项须为完整 URL；错误信息不含配置值）',
      );
    }
  }

  const tzName = e.TZ_NAME;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tzName });
  } catch {
    throw new Error('TZ_NAME 不是合法的 IANA 时区名（错误信息不含配置值）');
  }

  const llm =
    e.LLM_BASE_URL !== '' && e.LLM_API_KEY !== '' && e.LLM_MODEL !== ''
      ? {
          baseUrl: e.LLM_BASE_URL,
          apiKey: e.LLM_API_KEY,
          model: e.LLM_MODEL,
          timeoutMs: e.LLM_TIMEOUT_MS,
        }
      : null;

  return {
    host: e.HOST,
    port: e.PORT,
    dataDir: expandHome(e.DATA_DIR),
    tzName,
    accessMode: e.ACCESS_MODE,
    publicOrigins,
    owner: { username, password: e.PASSWORD },
    agent,
    sessionTtlMs: e.SESSION_TTL_DAYS * 86400_000,
    tokenTtlMs: e.TOKEN_TTL_HOURS * 3600_000,
    cookieSecure: e.COOKIE_SECURE,
    llm,
    backupKeepDays: e.BACKUP_KEEP_DAYS,
    logLevel: e.LOG_LEVEL,
    version: readVersion(),
  };
}

/** Host 校验列表（01 §5）：publicOrigins 的 host（含端口），加 loopback */
export function allowedHosts(c: Config): Set<string> {
  const s = new Set<string>([
    `127.0.0.1:${c.port}`,
    `localhost:${c.port}`,
    '[::1]:'.concat(String(c.port)),
    `127.0.0.1`,
    `localhost`,
  ]);
  for (const u of c.publicOrigins) s.add(u.host); // URL.host 已含非默认端口
  return s;
}

/** Origin / CSRF 校验列表：publicOrigins 的 origin，加 loopback origin */
export function allowedOrigins(c: Config): Set<string> {
  const s = new Set<string>([`http://127.0.0.1:${c.port}`, `http://localhost:${c.port}`]);
  for (const u of c.publicOrigins) s.add(u.origin);
  return s;
}
