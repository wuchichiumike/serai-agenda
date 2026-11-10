/**
 * 打开 SQLite（docs/05 db/open.ts）。node:sqlite DatabaseSync，WAL。
 */

import { chmodSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** 权限设置注入点类型（默认 fs.chmodSync；测试可注入故障，P2-3） */
export type ChmodFn = (path: string, mode: number) => void;

export interface OpenDbOptions {
  chmod?: ChmodFn;
}

export function openDb(file: string, opts: OpenDbOptions = {}): DatabaseSync {
  const chmod = opts.chmod ?? chmodSync;
  const db = new DatabaseSync(file);
  try {
    db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;',
    );
    // 数据文件权限 600 是 docs/05 的硬性要求（内存库跳过）：
    // 失败不再静默吞错，抛出中止启动（P2-3）。路径非凭据，保留以便诊断。
    if (file !== ':memory:' && existsSync(file)) {
      try {
        chmod(file, 0o600);
      } catch (e) {
        throw new Error(`无法将数据库文件权限设置为 600：${file}`, { cause: e });
      }
    }
  } catch (e) {
    // 失败时关闭已创建的连接，避免留下不可用连接（P2-3）；
    // 关闭异常不覆盖主因（chmod/PRAGMA 错误）。
    try {
      db.close();
    } catch {
      /* 主因优先 */
    }
    throw e;
  }
  return db;
}

export type { DatabaseSync };
