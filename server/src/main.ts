/**
 * agenda-server 入口（docs/05 main.ts、docs/01 §2）。
 * 启动：node --env-file=<repo>/.env server/dist/main.js
 */

import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { systemClock, type AppCtx, type Logger } from './ctx.js';
import { openDb } from './db/open.js';
import { pendingMigrationCount, runMigrations } from './db/migrate.js';
import { syncUsersFromConfig } from './auth/users.js';
import { buildApp } from './http/app.js';
import { EventBus } from './events/bus.js';
import { backupNow } from './maintenance/backup.js';
import { startScheduler } from './maintenance/scheduler.js';

function stdoutLogger(level: string): Logger {
  const lvl = (process.env['LOG_LEVEL'] ?? level) as
    | 'debug'
    | 'info'
    | 'warn'
    | 'error';
  const order = ['debug', 'info', 'warn', 'error'];
  const enabled = (l: string) => order.indexOf(l) >= order.indexOf(lvl);
  const write = (l: 'debug' | 'info' | 'warn' | 'error', msg: string, fields?: Record<string, unknown>) => {
    if (!enabled(l)) return;
    const line = fields ? { level: l, msg, ...fields } : { level: l, msg };
    process.stdout.write(`${JSON.stringify(line)}\n`);
  };
  return {
    debug: (m, f) => write('debug', m, f),
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f),
  };
}

export async function main(): Promise<void> {
  // 1. 配置
  let config;
  try {
    config = loadConfig(process.env);
  } catch (e) {
    // 只打印变量名/提示，绝不打印值
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
  const log = stdoutLogger(config.logLevel);

  // 2. 数据目录
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });

  // 3. 数据库 + 迁移（有待执行迁移时先备份）
  const dbFile = path.join(config.dataDir, 'agenda.db');
  const existed = existsSync(dbFile);
  const db = openDb(dbFile);
  const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
  if (existed && pendingMigrationCount(db, migrationsDir) > 0) {
    const file = backupNow(db, config.dataDir, 'pre-migrate');
    log.info(`pre-migrate backup: ${file}`);
  }
  const mig = runMigrations(db, migrationsDir);
  if (mig.to > mig.from) log.info(`migrations: ${mig.from} → ${mig.to}`);

  // 4. 账号同步；完成后清掉内存里的明文密码
  await syncUsersFromConfig(db, config, systemClock);
  config.owner.password = '';
  if (config.agent) config.agent.password = '';

  // 5. HTTP
  const ctx: AppCtx = { db, config, clock: systemClock, bus: new EventBus(), log };
  const app = await buildApp(ctx);
  await app.listen({ host: config.host, port: config.port });
  log.info(`agenda-server ${config.version} listening on http://${config.host}:${config.port}`);

  // 6. 维护调度
  const stopScheduler = startScheduler(ctx);

  // 7. 优雅退出
  let closing = false;
  const shutdown = (signal: string): void => {
    if (closing) return;
    closing = true;
    log.info(`shutdown (${signal})`);
    const finish = (): void => {
      try {
        db.close();
      } catch {
        /* 已关闭 */
      }
      process.exit(0);
    };
    stopScheduler();
    app.close().then(finish, finish);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
