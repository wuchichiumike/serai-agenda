/**
 * 前端入口（Phase 3 按 docs/06 从 prototype/ 移植全部视图；Phase 0 仅脚手架占位）。
 */

import { HOUR_MAX, HOUR_MIN } from '@serai-agenda/shared';

const app = document.getElementById('app');
if (app) {
  app.textContent = `SerAI Agenda · 脚手架就绪（槽位 ${HOUR_MIN}:00–${HOUR_MAX}:00）`;
}
