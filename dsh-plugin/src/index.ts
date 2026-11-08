/**
 * dsh-serai-agenda 插件入口（Phase 5 按 docs/08 接入 cordis 与 agenda_* 工具；
 * Phase 0 仅脚手架占位）。
 */

import { parseOps } from '@serai-agenda/shared';

export const PLUGIN_NAME = 'dsh-serai-agenda';

/** Phase 5 的 client.ts 将复用这个入口做冒烟测试 */
export function __scaffoldSmoke(): boolean {
  try {
    parseOps([{ op: 'slot.clear', date: '2026-11-09', hour: 9 }]);
    return true;
  } catch {
    return false;
  }
}
