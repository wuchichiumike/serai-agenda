/**
 * agenda doctor（docs/09 §5）。九项检查，每项输出 ✓/✗ + 修复提示。
 * 外部依赖（tunnel 运行态、公网 200、tailscale serve）未安装/未运行时
 * 输出 ✗ + 提示，不抛异常。输出绝不包含任何凭据值，也不回显 .env 原始行，
 * 坏行只报行号。
 *
 * 依赖全部注入（fetch/exec/now/输出），便于单测；cli 提供真实实现。
 * 与 cli 共享的判定/文案 helper 在此导出（cli.ts import，避免循环依赖）：
 *   - envPermCheck(mode)  ：.env 权限口径（mode & 0o077 === 0 通过）
 *   - formatBadLines(...) ：.env 坏行行号文案（只报行号）
 */

import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { LLM_DOCTOR_MIN_TOKENS } from '../agent/llm.js';
import type { Config } from '../config.js';
import { openDb } from '../db/open.js';
import { currentVersion, pendingMigrationCount } from '../db/migrate.js';

export type CmdResult = { code: number; stdout: string; stderr: string };
export type ExecFn = (file: string, args: string[]) => Promise<CmdResult>;

export type DoctorDeps = {
  config: Config;
  envFile: string | null;
  repoRoot: string;
  migrationsDir: string;
  uid: number;
  /** P2-1：cli 的 loadEnvForCli 解析出的 .env 语法坏行行号（缺省 []） */
  envBadLines?: number[];
  now?: () => number;
  fetchFn?: typeof fetch;
  exec?: ExecFn;
  out?: (line: string) => void;
};

export type CheckMark = 'ok' | 'warn' | 'fail' | 'skip';
export type CheckResult = {
  n: number;
  title: string;
  mark: CheckMark;
  detail: string;
  hint?: string;
};
export type DoctorReport = { exitCode: number; checks: CheckResult[] };

const MARK: Record<CheckMark, string> = { ok: '✓', warn: '⚠', fail: '✗', skip: '─' };
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
const DAILY_RE = /^agenda-\d{8}-\d{6}-daily\.db$/;

// ---------------------------------------------------------------------------
// 与 cli 共享的判据/文案（P2-2）
// ---------------------------------------------------------------------------

export type EnvPermResult = { ok: boolean; octal: string; text: string; hint?: string };

/**
 * .env 权限判定（docs/09 §5.1）：`mode & 0o077 === 0` 通过（600 推荐，400/700 亦通过）。
 * text 始终包含真实八进制权限，不做「一律显示 600」的失真美化。
 */
export function envPermCheck(mode: number): EnvPermResult {
  const octal = (mode & 0o777).toString(8).padStart(3, '0');
  if ((mode & 0o077) === 0) {
    return { ok: true, octal, text: `权限 ${octal}（无组/其他位）` };
  }
  return {
    ok: false,
    octal,
    text: `权限 ${octal} 过宽（组/其他位非 0）`,
    hint: '对 .env 执行 chmod 600（组/其他用户不可读写）',
  };
}

/** 坏行文案：只输出行号，绝不回显原始行内容。空数组返回 ''。 */
export function formatBadLines(badLines: number[]): string {
  if (badLines.length === 0) return '';
  return `第 ${badLines.join(', ')} 行不是 KEY=VALUE`;
}

// ---------------------------------------------------------------------------

export const defaultExec: ExecFn = (file, args) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: 15000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ code: 0, stdout, stderr });
          return;
        }
        const e = err as NodeJS.ErrnoException & { code?: string | number; killed?: boolean };
        let code: number;
        if (typeof e.code === 'number') code = e.code;
        else if (e.code === 'ENOENT') code = 127;
        else if (e.killed) code = 124;
        else code = 1;
        resolve({ code, stdout: stdout ?? '', stderr: stderr || err.message });
      },
    );
  });

function jsonHasNeedle(v: unknown, needle: string): boolean {
  if (typeof v === 'string') return v.includes(needle);
  if (Array.isArray(v)) return v.some((x) => jsonHasNeedle(x, needle));
  if (v !== null && typeof v === 'object') {
    return Object.values(v as Record<string, unknown>).some((x) => jsonHasNeedle(x, needle));
  }
  return false;
}

async function getJson(
  fetchFn: typeof fetch,
  url: string,
  init?: RequestInit,
): Promise<{ status: number; headers: Headers; json: unknown } | { status: number; error: true }> {
  const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(8000) });
  if (!res.ok) return { status: res.status, error: true as const };
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
}

export async function runDoctor(deps: DoctorDeps): Promise<DoctorReport> {
  const { config } = deps;
  const now = deps.now ?? Date.now;
  const fetchFn = deps.fetchFn ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const exec = deps.exec ?? defaultExec;
  const out = deps.out ?? ((s: string) => process.stdout.write(`${s}\n`));
  const envBadLines = deps.envBadLines ?? [];
  const base = `http://127.0.0.1:${config.port}`;
  const checks: CheckResult[] = [];
  const add = (c: CheckResult): void => {
    checks.push(c);
    out(`${MARK[c.mark]} ${c.n} · ${c.title}：${c.detail}`);
    if (c.mark === 'fail' && c.hint) out(`    → 提示：${c.hint}`);
  };

  // ---- 1. .env 存在、权限（无组/其他位）、必填齐全、格式正确、被 git 忽略 ----
  {
    if (!deps.envFile || !existsSync(deps.envFile)) {
      add({
        n: 1,
        title: '.env',
        mark: 'fail',
        detail: '找不到 .env',
        hint: '复制 .env.example 为 .env 并填写 USERNAME/PASSWORD（chmod 600）',
      });
    } else {
      const parts: string[] = [];
      let bad = false;
      let hint: string | undefined;

      // 权限：与 check-env 共用 envPermCheck 口径，文案带真实 octal
      try {
        const perm = envPermCheck(statSync(deps.envFile).mode);
        parts.push(perm.text);
        if (!perm.ok) {
          bad = true;
          hint = perm.hint ?? `chmod 600 ${deps.envFile}`;
        }
      } catch {
        bad = true;
        parts.push('权限无法读取');
        hint = `chmod 600 ${deps.envFile}`;
      }

      // 必填项：由 cli 的 loadConfig（zod）先行校验，缺项时 cli 以「✗ 1 · .env」直接退出，
      // 因此走到这里代表必填齐全——这是与文件语法相互独立的一种结果。
      parts.push('必填齐全');

      // 文件语法：独立结果（来自 cli 的 loadEnvForCli；只报行号，绝不回显原始行）
      if (envBadLines.length > 0) {
        bad = true;
        parts.push(`格式坏行(${formatBadLines(envBadLines)})`);
        hint = hint ?? 'pnpm agenda check-env 查看坏行行号并修正 .env（只报行号，不回显内容）';
      } else {
        parts.push('格式正确');
      }

      const gi = await exec('git', ['-C', deps.repoRoot, 'check-ignore', '-q', '.env']);
      if (gi.code === 0) {
        parts.push('git 已忽略');
      } else if (gi.code === 1) {
        bad = true;
        parts.push('git 未忽略 .env');
        hint = hint ?? '在 .gitignore 加入 .env';
      } else {
        bad = true;
        parts.push('git check-ignore 不可用');
        hint = hint ?? 'git 未安装或仓库未初始化，无法确认 .env 被忽略';
      }

      add({
        n: 1,
        title: '.env',
        mark: bad ? 'fail' : 'ok',
        detail: parts.join('，'),
        hint,
      });
    }
  }
  // ---- 2. 数据目录可写；integrity_check；schema 最新 ----
  {
    const dbFile = path.join(config.dataDir, 'agenda.db');
    let dirOk = true;
    try {
      accessSync(config.dataDir, constants.W_OK);
    } catch {
      dirOk = false;
      add({
        n: 2,
        title: '数据与 schema',
        mark: 'fail',
        detail: `数据目录不可写或不存在：${config.dataDir}`,
        hint: 'mkdir -p 并 chmod 700（服务启动也会自动创建，见 09 §1）',
      });
    }
    if (dirOk) {
      if (!existsSync(dbFile)) {
        add({
          n: 2,
          title: '数据与 schema',
          mark: 'fail',
          detail: `${dbFile} 不存在`,
          hint: '启动一次服务完成迁移（launchctl bootstrap / pnpm dev）',
        });
      } else {
        let mark: CheckMark = 'ok';
        const bits: string[] = [];
        let hint: string | undefined;
        const db = openDb(dbFile);
        try {
          const row = db.prepare('PRAGMA integrity_check').get() as Record<string, string> | undefined;
          const verdict = row ? Object.values(row)[0] : undefined;
          if (verdict !== 'ok') {
            mark = 'fail';
            bits.push(`integrity_check=${String(verdict)}`);
            hint = '按 09 §6 用最近备份恢复';
          } else {
            bits.push('integrity ok');
          }
          const cur = currentVersion(db);
          const pending = pendingMigrationCount(db, deps.migrationsDir);
          if (pending > 0) {
            mark = 'fail';
            bits.push(`schema_version=${cur}，有 ${pending} 个待执行迁移`);
            hint = hint ?? '启动服务自动迁移（迁移前自动备份）';
          } else {
            bits.push(`schema_version=${cur} 最新`);
          }
        } finally {
          db.close();
        }
        add({ n: 2, title: '数据与 schema', mark, detail: bits.join('，'), hint });
      }
    }
  }

  // ---- 3. 本机 health ----
  let localUp = false;
  {
    try {
      const r = await getJson(fetchFn, `${base}/api/health`);
      if (r.status === 200 && !('error' in r)) {
        localUp = true;
        const v = (r.json as { version?: string } | null)?.version ?? '?';
        add({ n: 3, title: '本机 health', mark: 'ok', detail: `${base}/api/health → 200（v${v}）` });
      } else {
        add({
          n: 3,
          title: '本机 health',
          mark: 'fail',
          detail: `${base}/api/health → HTTP ${r.status}`,
          hint: '服务未响应：launchctl kickstart -k gui/$UID/com.serai.agenda.server',
        });
      }
    } catch {
      add({
        n: 3,
        title: '本机 health',
        mark: 'fail',
        detail: `${base}/api/health 无响应`,
        hint: '服务未运行：bash deploy/install.sh 或 launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.serai.agenda.server.plist',
      });
    }
  }

  // ---- 4. Cloudflare（ACCESS_MODE 含 cloudflare 时） ----
  if (config.accessMode === 'cloudflare' || config.accessMode === 'both') {
    const bits: string[] = [];
    let ok = true;
    let hint: string | undefined;
    const lp = await exec('launchctl', ['print', `gui/${deps.uid}/com.serai.agenda.tunnel`]);
    if (lp.code === 0 && /state\s*=\s*running/.test(lp.stdout)) {
      bits.push('tunnel 运行中');
    } else {
      ok = false;
      bits.push('tunnel 未运行');
      hint = '未安装/未启动：bash deploy/install.sh（需 deploy/cloudflared.yml，见 09 §3）';
    }
    const pub = config.publicOrigins.find((u) => u.protocol === 'https:' && !u.hostname.endsWith('.ts.net'));
    if (!pub) {
      ok = false;
      bits.push('PUBLIC_ORIGINS 无公网 https 域名');
      hint = hint ?? '在 .env 的 PUBLIC_ORIGINS 填入域名并重启服务';
    } else {
      try {
        const res = await fetchFn(`${pub.origin}/api/health`, { signal: AbortSignal.timeout(8000) });
        const cf = res.headers.get('cf-ray');
        if (res.status === 200 && cf) bits.push(`${pub.hostname} → 200 + cf-ray`);
        else {
          ok = false;
          bits.push(`${pub.hostname} → HTTP ${res.status}${cf ? '' : '，无 cf-ray 头'}`);
          hint = hint ?? '检查 DNS 与 cloudflared tunnel info agenda-mac（09 §3 验收）';
        }
      } catch {
        ok = false;
        bits.push(`${pub.hostname} 不可达`);
        hint = hint ?? '检查 DNS 与 cloudflared tunnel info agenda-mac（09 §3 验收）';
      }
    }
    add({ n: 4, title: 'Cloudflare 入口', mark: ok ? 'ok' : 'fail', detail: bits.join('，'), hint });
  } else {
    add({ n: 4, title: 'Cloudflare 入口', mark: 'skip', detail: `ACCESS_MODE=${config.accessMode}，未启用` });
  }

  // ---- 5. Tailscale（ACCESS_MODE 含 tailscale 时） ----
  if (config.accessMode === 'tailscale' || config.accessMode === 'both') {
    const ss = await exec('tailscale', ['serve', 'status', '--json']);
    if (ss.code === 127) {
      add({
        n: 5,
        title: 'Tailscale 入口',
        mark: 'fail',
        detail: 'tailscale 未安装',
        hint: 'brew install tailscale；然后 tailscale serve --bg --https=443 ' + base,
      });
    } else if (ss.code !== 0) {
      add({
        n: 5,
        title: 'Tailscale 入口',
        mark: 'fail',
        detail: 'tailscale serve status 失败',
        hint: '检查 tailscale 登录状态（tailscale status）',
      });
    } else {
      let mapped = false;
      try {
        mapped = jsonHasNeedle(JSON.parse(ss.stdout), `127.0.0.1:${config.port}`);
      } catch {
        mapped = false;
      }
      const st = await exec('tailscale', ['status', '--json']);
      let origin: string | null = null;
      try {
        const st1 = JSON.parse(st.stdout) as { DNSName?: string; Self?: { DNSName?: string } };
        // tailscale 1.104+ 把本机 DNSName 放在 Self 下，顶层键不再存在
        const dns = st1.DNSName ?? st1.Self?.DNSName;
        if (dns) origin = `https://${dns.replace(/\.$/, '')}`;
      } catch {
        origin = null;
      }
      const inOrigins = origin !== null && config.publicOrigins.some((u) => u.origin === origin);
      const bits = [mapped ? `serve 已映射 → 127.0.0.1:${config.port}` : 'serve 无到本机端口的映射'];
      if (origin) bits.push(inOrigins ? `${origin.replace(/^https:\/\//, '')} 在 PUBLIC_ORIGINS` : `${origin.replace(/^https:\/\//, '')} 不在 PUBLIC_ORIGINS`);
      add({
        n: 5,
        title: 'Tailscale 入口',
        mark: mapped && inOrigins ? 'ok' : 'fail',
        detail: bits.join('，'),
        hint: mapped
          ? `把 ${origin ?? 'https://<machine>.<tailnet>.ts.net'} 追加进 .env 的 PUBLIC_ORIGINS 并重启服务（09 §4；不要开 Funnel）`
          : `tailscale serve --bg --https=443 ${base}`,
      });
    }
  } else {
    add({ n: 5, title: 'Tailscale 入口', mark: 'skip', detail: `ACCESS_MODE=${config.accessMode}，未启用` });
  }

  // ---- 6. 最近 26 小时有 daily 备份 ----
  {
    const dir = path.join(config.dataDir, 'backups');
    const cutoff = now() - 26 * 3600_000;
    let latest: { name: string; mtime: number } | null = null;
    if (existsSync(dir)) {
      for (const name of readdirSync(dir)) {
        if (!DAILY_RE.test(name)) continue;
        try {
          const m = statSync(path.join(dir, name)).mtimeMs;
          if (!latest || m > latest.mtime) latest = { name, mtime: m };
        } catch {
          /* 文件刚被轮转删除 */
        }
      }
    }
    if (latest && latest.mtime >= cutoff) {
      add({ n: 6, title: 'daily 备份', mark: 'ok', detail: `${latest.name}（26h 内）` });
    } else {
      add({
        n: 6,
        title: 'daily 备份',
        mark: 'fail',
        detail: latest ? `最近 daily 是 ${latest.name}，超过 26 小时` : '没有 daily 备份文件',
        hint: '调度器每天自动备份（05 maintenance）；先手动 pnpm agenda backup 验证链路',
      });
    }
  }

  // ---- 7. HOST 非 loopback 警告 ----
  if (LOOPBACK.has(config.host)) {
    add({ n: 7, title: '监听地址', mark: 'ok', detail: `HOST=${config.host}（loopback，D6）` });
  } else {
    add({
      n: 7,
      title: '监听地址',
      mark: 'warn',
      detail: `HOST=${config.host} 非 loopback：端口直接暴露，无 TLS`,
      hint: '推荐保持 127.0.0.1 走 tunnel/serve（09 §4）',
    });
  }

  // ---- 8. 真实换 token + logout ----
  {
    if (!localUp) {
      add({ n: 8, title: '凭据换 token', mark: 'fail', detail: '跳过：本机服务未响应（见 3）', hint: '先让 3 变 ✓' });
    } else {
      try {
        const r = await fetchFn(`${base}/api/auth/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            username: config.owner.username,
            password: config.owner.password,
            client: 'doctor',
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (r.status !== 200) {
          add({
            n: 8,
            title: '凭据换 token',
            mark: 'fail',
            detail: `POST /api/auth/token → HTTP ${r.status}`,
            hint: r.status === 429
              ? '登录限流中，等 retryAfterSec 后重试'
              : '.env 的 USERNAME/PASSWORD 与运行中服务不一致：改 .env 后 kickstart 重启服务',
          });
        } else {
          const body = (await r.json()) as { token?: string };
          if (!body.token) {
            add({ n: 8, title: '凭据换 token', mark: 'fail', detail: '响应缺少 token 字段' });
          } else {
            const lo = await fetchFn(`${base}/api/auth/logout`, {
              method: 'POST',
              headers: { authorization: `Bearer ${body.token}` },
              signal: AbortSignal.timeout(8000),
            });
            add({
              n: 8,
              title: '凭据换 token',
              mark: lo.status === 204 ? 'ok' : 'warn',
              detail: `token 200（client=doctor），logout ${lo.status}`,
              hint: lo.status === 204 ? undefined : 'token 换取成功但 logout 未 204，检查会话清理',
            });
          }
        }
      } catch (e) {
        add({
          n: 8,
          title: '凭据换 token',
          mark: 'fail',
          detail: `请求失败：${e instanceof Error ? e.message : String(e)}`,
          hint: '服务未运行（见 3）',
        });
      }
    }
  }

  // ---- 9. LLM 最小请求（max_tokens=64，07 §1） ----
  if (!config.llm) {
    add({ n: 9, title: 'LLM 连通', mark: 'skip', detail: 'LLM_* 未配置齐全，跳过' });
  } else {
    const t0 = Date.now();
    try {
      const res = await fetchFn(`${config.llm.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${config.llm.apiKey}`,
        },
        body: JSON.stringify({
          model: config.llm.model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: LLM_DOCTOR_MIN_TOKENS,
          stream: false,
        }),
        signal: AbortSignal.timeout(Math.max(config.llm.timeoutMs, 15000)),
      });
      const ms = Date.now() - t0;
      add({
        n: 9,
        title: 'LLM 连通',
        mark: res.status === 200 ? 'ok' : 'fail',
        detail: `chat/completions（max_tokens=${LLM_DOCTOR_MIN_TOKENS}）→ HTTP ${res.status}，${ms}ms`,
        hint: res.status === 200 ? undefined : '检查 .env 的 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL（07 §1）',
      });
    } catch {
      const ms = Date.now() - t0;
      add({
        n: 9,
        title: 'LLM 连通',
        mark: 'fail',
        detail: `chat/completions 网络失败，${ms}ms`,
        hint: '检查 LLM_BASE_URL 可达性（07 §1）',
      });
    }
  }

  const exitCode = checks.some((c) => c.mark === 'fail') ? 1 : 0;
  out(
    exitCode === 0
      ? `doctor：${checks.filter((c) => c.mark === 'ok').length} ✓${checks.some((c) => c.mark === 'warn') ? '（含 ⚠ 警告）' : ''}，无失败项`
      : `doctor：${checks.filter((c) => c.mark === 'fail').length} 项 ✗`,
  );
  return { exitCode, checks };
}
