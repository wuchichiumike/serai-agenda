/**
 * agenda-server 入口（Phase 2 接入 Fastify；Phase 0 仅脚手架占位）。
 * 启动方式：node --env-file=<repo>/.env server/dist/main.js（docs/01 §2）。
 */

import { MAX_OPS_PER_CHANGE } from '@serai-agenda/shared';

const host = process.env['HOST'] ?? '127.0.0.1';
const port = Number(process.env['PORT'] ?? '8080');

console.log(
  `[agenda-server] scaffold ok (shared loaded, MAX_OPS_PER_CHANGE=${MAX_OPS_PER_CHANGE})`,
);
console.log(
  `[agenda-server] would listen on http://${host}:${port} — Fastify arrives in Phase 2`,
);
