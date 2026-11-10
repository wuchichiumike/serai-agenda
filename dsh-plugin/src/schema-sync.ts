/**
 * [DefectFix-DG4] 插件端 schema 快照同步（sol-D D2「安装快照漂移」的运行时闭环）。
 *
 * 语义（契约：test/schema-sync.test.ts）：
 * - 启动时 fire-and-forget 拉取 GET /api/ops/schema；
 * - 成功且形状合法 → 运行时速查表（getQuickref()）替换为服务端派生版，
 *   agenda_apply 本地校验失败的报错尾部即用服务端版说明（推广 D6「schema 单一来源」机理）；
 * - 服务端指纹 ≠ 捆绑指纹 → console.warn 一次 + getStalenessNote() 提供一行提示，
 *   agenda_apply 每次返回文本头部拼接该行，提示重装；
 * - 404 / 网络异常 / 200 坏形状 → 静默回落捆绑 OP_QUICKREF，零告警零劣化。
 *
 * 循环依赖注意：本模块 import tools.js 的 OP_QUICKREF，tools.js 又 import 本模块的
 * getQuickref/getStalenessNote。OP_QUICKREF 只在函数体内读取（模块求值期不触碰），
 * 避免 ESM 循环初始化 TDZ；tools.ts 的捆绑常量本身绝不改动（G2 元测试比对的是常量）。
 */

import { opsSchemaVersion, type OpsSchemaResponse } from '@serai-agenda/shared';
import { OP_QUICKREF } from './tools.js';

/** 捆绑 shared schema 的版本指纹（sha256 规范化 JSON 前 16 位）。 */
export const BUNDLED_SCHEMA_VERSION = opsSchemaVersion();

/** 只依赖 client.get，便于测试注入，也避免直接 fetch。 */
export interface SchemaClient {
  get<T>(path: string, signal?: AbortSignal): Promise<T>;
}

export type SchemaSyncOutcome = 'synced' | 'fallback';

let syncedQuickref: string | null = null;
let stalenessNote: string | null = null;
let staleWarned = false;

/**
 * 200 响应形状校验。刻意不比较 version 与 BUNDLED_SCHEMA_VERSION——
 * 版本不同是合法「落后」状态，不是坏形状；坏形状只由字段类型与 quickref 非空判定
 * （空 quickref 会污染报错尾部，必须拒绝）。
 */
function isOpsSchemaResponse(value: unknown): value is OpsSchemaResponse {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c['version'] === 'string' &&
    c['version'].length > 0 &&
    typeof c['opCount'] === 'number' &&
    Number.isFinite(c['opCount']) &&
    typeof c['schema'] === 'object' &&
    c['schema'] !== null &&
    !Array.isArray(c['schema']) &&
    typeof c['quickref'] === 'string' &&
    c['quickref'].length > 0
  );
}

function staleMessage(serverVersion: string): string {
  return `插件 schema 落后于服务端（服务端 ${serverVersion}，捆绑 ${BUNDLED_SCHEMA_VERSION}），请重装插件以同步最新协议说明与校验。`;
}

/**
 * 拉取服务端 schema 快照（启动期唯一入口，不抛错）：
 * 成功且合法 → 'synced'（速查表替换；落后则 warn 一次并置提示）；
 * 404 / 离线 / 坏形状 → 'fallback'（不触碰运行时状态、不发第二次请求）。
 */
export async function refreshSchemaSnapshot(client: SchemaClient): Promise<SchemaSyncOutcome> {
  let response: unknown;
  try {
    response = await client.get<unknown>('/api/ops/schema');
  } catch {
    return 'fallback'; // NotFound、离线、超时等一律静默回落
  }
  if (!isOpsSchemaResponse(response)) return 'fallback';

  syncedQuickref = response.quickref; // 保留服务端字符串引用（测试断言引用相等）

  if (response.version === BUNDLED_SCHEMA_VERSION) {
    stalenessNote = null;
  } else {
    stalenessNote = staleMessage(response.version);
    if (!staleWarned) {
      staleWarned = true;
      console.warn(stalenessNote);
    }
  }
  return 'synced';
}

/** 运行时速查表：同步成功用服务端版，否则回落捆绑 OP_QUICKREF（同一引用）。 */
export function getQuickref(): string {
  return syncedQuickref ?? OP_QUICKREF;
}

/** agenda_apply 返回头部拼接的落后提示；无落后时 null。 */
export function getStalenessNote(): string | null {
  return stalenessNote;
}

/** 测试隔离：恢复冷启动状态（仅捆绑版）。 */
export function resetSchemaSyncForTest(): void {
  syncedQuickref = null;
  stalenessNote = null;
  staleWarned = false;
}
