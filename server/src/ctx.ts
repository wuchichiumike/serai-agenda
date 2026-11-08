/**
 * 应用上下文与依赖注入约定（docs/05 通用约定）：
 * 所有 DB 函数第一参数 db: DatabaseSync；时间统一由 clock.now() 提供。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { ChangeSource } from '@serai-agenda/shared';
import type { Config } from './config.js';
import type { EventBus } from './events/bus.js';

export type Clock = { now(): number };

export const systemClock: Clock = { now: () => Date.now() };

/** 结构化日志的最小接口（生产为 pino；测试注入静默实现） */
export type Logger = {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
};

export const silentLog: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};

export type Source = ChangeSource;

export type AppCtx = {
  db: DatabaseSync;
  config: Config;
  clock: Clock;
  bus: EventBus;
  log: Logger;
};
