/**
 * dsh-serai-agenda：让 dsh 会话里的模型读写 SerAI Agenda（docs/08）。
 * 插件只是 HTTP 客户端，不直接访问 SQLite。
 *
 * 安装：`dsh plugin --profile desktop add /Users/mikewu/Desktop/serai-agenda/dsh-plugin`
 *
 * @module dsh-serai-agenda
 */

import type { Context } from '@deepseek-ai/cordis';
// 声明合并让 ctx.systemPrompt / ctx.tools 可见
import type {} from '@deepseek-ai/dsh-system-prompt';
import type {} from '@deepseek-ai/dsh-tools';
import { Config } from './config.js';
import type { Config as ConfigType } from './config.js';
import { AgendaClient } from './agenda-client.js';
import { registerAgendaTools } from './tools.js';
import { refreshSchemaSnapshot } from './schema-sync.js';
import { AGENDA_PROMPT } from './prompt.js';
import { registerPanelProxy } from './proxy.js';

export const name = 'serai-agenda';
export const inject = ['tools', 'systemPrompt'];

export function apply(ctx: Context, config: ConfigType): void {
  const client = new AgendaClient(config);
  registerAgendaTools(ctx, client, config);
  // [DefectFix-DG4] 启动拉取服务端 schema 快照（fire-and-forget，异常吞掉零劣化）：
  // 成功则运行时速查表换服务端版；落后 warn 一次并在 agenda_apply 返回头提示重装。
  void refreshSchemaSnapshot(client).catch(() => {});
  ctx.systemPrompt.section({
    name: 'serai-agenda:usage',
    order: config.promptOrder,
    text: () => AGENDA_PROMPT,
  });
  if (config.panel) {
    registerPanelProxy(ctx, client);
  }
}

export { AgendaClient, AgendaError } from './agenda-client.js';
export { loadCredentials, parseDotEnv } from './credentials.js';
export { Config };
export type { ConfigType };
