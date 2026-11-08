/**
 * 插件配置（docs/08 §2）。
 *
 * credentialsFile 默认指向本项目根 .env（项目已从 ~/Downloads 搬家，
 * 08 §2 原文中的旧路径按 captain 交接统一替换为 Desktop 路径）。
 */

import z from '@deepseek-ai/schemastery';

export interface Config {
  baseUrl: string;
  credentialsFile: string;
  confirmWrites: boolean;
  requestTimeoutMs: number;
  promptOrder: number;
  panel: boolean;
}

export const Config: z<Config> = z.object({
  baseUrl: z.string().default('http://127.0.0.1:8080'),
  credentialsFile: z.string().default('/Users/mikewu/Desktop/serai-agenda/.env'),
  confirmWrites: z.boolean().default(false),
  requestTimeoutMs: z.natural().default(15000),
  promptOrder: z.natural().default(130),
  panel: z.boolean().default(false),
});
