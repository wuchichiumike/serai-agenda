/**
 * 变更列表 / 详情 / 撤销（docs/04 §3 写入、docs/05 routes/changes.ts）。
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ChangeBrief } from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { AppError } from '../errors.js';
import { getChange, listChanges, undoChange } from '../domain/undo.js';
import { authOf, requireAuth } from '../http/guards.js';

const UndoBody = z.object({ force: z.boolean().optional() });

export function registerChangesRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get(
    '/api/changes',
    { preHandler: requireAuth(ctx) },
    (req: FastifyRequest): { items: ChangeBrief[] } => {
      const q = req.query as { limit?: string; before?: string };
      const limit = Math.max(1, Math.min(Number(q.limit ?? 30) || 30, 100));
      return { items: listChanges(ctx.db, ctx.clock, { limit, before: q.before }) };
    },
  );

  app.get('/api/changes/:id', { preHandler: requireAuth(ctx) }, (req: FastifyRequest) => {
    const { id } = req.params as { id: string };
    const detail = getChange(ctx.db, ctx.clock, id);
    if (!detail) throw new AppError('NotFound', '变更记录不存在');
    return detail;
  });

  app.post('/api/changes/:id/undo', { preHandler: requireAuth(ctx) }, (req: FastifyRequest) => {
    const { id } = req.params as { id: string };
    const body = UndoBody.parse(req.body ?? {});
    const auth = authOf(req);
    return undoChange(ctx, id, {
      userId: auth.userId,
      role: auth.role,
      sessionId: auth.sessionId,
      force: body.force,
    });
  });
}
