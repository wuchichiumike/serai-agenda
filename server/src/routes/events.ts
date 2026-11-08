/**
 * SSE 推送（docs/04 §3 推送与导出、docs/05 routes/events.ts）。
 * 事件 change：{ changeId, scopes, source, originSession }；owner 和 agent 都可订阅。
 */

import type { FastifyInstance } from 'fastify';
import type { ChangeEvent } from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { openSse } from '../http/sse.js';
import { requireAuth } from '../http/guards.js';

export function registerEventsRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get('/api/events', { preHandler: requireAuth(ctx) }, (req, reply) => {
    const sse = openSse(reply);
    const unsubscribe = ctx.bus.subscribe((e) => {
      const data: ChangeEvent = {
        changeId: e.changeId,
        scopes: e.scopes,
        source: e.source,
        originSession: e.originSession ?? null,
      };
      sse.send('change', data);
    });
    sse.onClose(unsubscribe);
    sse.comment('open');
  });
}
