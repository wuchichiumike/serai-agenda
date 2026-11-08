/**
 * 读取项目 .env 里的 USERNAME / PASSWORD / AGENDA_BASE_URL（docs/08 §3）。
 *
 * - 只读这三个键；LLM_API_KEY 等其它键一律忽略，也不放进内存。
 * - 不读进程环境变量里的 USERNAME，避免被 shell 环境意外覆盖。
 * - 路径里的 `~` 展开为用户主目录。
 * - 权限比 600 宽松时 console.warn 提示一次，不中断运行。
 * - 缺少用户名/密码时抛错；错误信息含文件路径与变量名，绝不含密码内容。
 */

import { statSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Credentials {
  baseUrl?: string;
  username: string;
  password: string;
}

/** 已提示过权限警告的文件（进程内只提示一次） */
const permissionWarned = new Set<string>();

export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/** 解析 `KEY=VALUE` 逐行文本：支持 `#` 注释、引号值、`export` 前缀。 */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    let key = line.slice(0, eq).trim();
    if (key.startsWith('export ')) key = key.slice(7).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      // 未加引号时去掉行尾注释（空格 + #）
      const hash = value.indexOf(' #');
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

export function loadCredentials(file: string): Credentials {
  const abs = expandHome(file);
  let text: string;
  try {
    text = readFileSync(abs, 'utf8');
  } catch {
    throw new Error(
      `SerAI Agenda 凭证文件不存在或不可读：${abs}（需要其中的 USERNAME 和 PASSWORD）`,
    );
  }
  try {
    const mode = statSync(abs).mode & 0o777;
    if (mode !== 0o600 && !permissionWarned.has(abs)) {
      permissionWarned.add(abs);
      console.warn(
        `SerAI Agenda：凭证文件 ${abs} 权限为 ${mode.toString(8)}，建议 chmod 600。`,
      );
    }
  } catch {
    /* 权限检查失败不影响读取 */
  }
  const env = parseDotEnv(text);
  const username = env['USERNAME'] ?? '';
  const password = env['PASSWORD'] ?? '';
  if (username === '' || password === '') {
    const missing = [username === '' ? 'USERNAME' : null, password === '' ? 'PASSWORD' : null]
      .filter((k): k is string => k !== null)
      .join(' / ');
    throw new Error(`SerAI Agenda 凭证文件 ${abs} 缺少 ${missing}`);
  }
  const baseUrl = env['AGENDA_BASE_URL'];
  return {
    ...(baseUrl !== undefined && baseUrl !== '' ? { baseUrl } : {}),
    username,
    password,
  };
}
