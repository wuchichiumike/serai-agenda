/**
 * Phase 3 验收 E2E（docs/10 §Phase 3.2/3.3）：真实 server（tsx main.ts）+ 临时 DATA_DIR。
 * 凭据运行时随机生成，只进 webServer env，不落盘不进日志。
 */

import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type FullConfig } from '@playwright/test';

const REPO = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
export const PORT = 18099;
export const BASE_URL = `http://127.0.0.1:${PORT}`;

// 凭据生成一次即复用（config 模块可能被 worker 侧再次求值，每次重写随机密码会与服务端
// 启动 env 脱节 → 401）。写 tmpdir 0600 文件，不落仓库、不进日志。
export const CRED_FILE = path.join(os.tmpdir(), `serai-e2e-cred-${PORT}.json`);
let PW = '';
if (existsSync(CRED_FILE)) {
  try {
    PW = (JSON.parse(readFileSync(CRED_FILE, 'utf8')) as { password: string }).password;
  } catch {
    PW = '';
  }
}
if (!PW) {
  PW = randomBytes(12).toString('hex');
  writeFileSync(CRED_FILE, JSON.stringify({ username: 'qa_e2e', password: PW }), {
    mode: 0o600,
  });
}
process.env['E2E_USERNAME'] = 'qa_e2e';
process.env['E2E_PASSWORD'] = PW;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  workers: 1, // 共享一个 server + 同一账号，串行避免数据互扰
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: path.join(REPO, 'node_modules', '.bin', 'tsx') + ' ' + path.join(REPO, 'server', 'src', 'main.ts'),
    cwd: REPO,
    env: {
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DATA_DIR: mkdtempSync(path.join(os.tmpdir(), 'serai-e2e-')),
      USERNAME: 'qa_e2e',
      PASSWORD: PW,
      COOKIE_SECURE: '0',
      TZ_NAME: 'Asia/Shanghai',
      LOG_LEVEL: 'error',
      ACCESS_MODE: 'cloudflare',
      PUBLIC_ORIGINS: 'https://agenda.serainetwork.com',
    },
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 30_000,
  },
});

export async function globalSetupHint(_config: FullConfig): Promise<void> {
  /* 占位：凭据经 process.env 传递，无需额外 setup */
}
