/**
 * 导出（docs/04 §3 推送与导出、docs/05 routes/export.ts）。
 * owner 专属；包含所有业务表，不含 users / sessions / changes。
 * cli `agenda export <file>` 复用 exportAll。
 */

import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ExportPayload } from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { requireAuth } from '../http/guards.js';

const EXPORT_TABLES = [
  'days',
  'slots',
  'months',
  'todos',
  'habits',
  'years',
  'list_items',
  'readings',
  'movies',
  'projects',
  'project_groups',
  'project_items',
] as const;

export function exportAll(db: DatabaseSync, now: number): ExportPayload {
  const tables: Record<string, unknown[]> = {};
  for (const t of EXPORT_TABLES) {
    tables[t] = db.prepare(`SELECT * FROM ${t}`).all();
  }
  return { exportedAt: now, tables };
}

function yyyymmdd(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

export function registerExportRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.get(
    '/api/export',
    { preHandler: requireAuth(ctx, { roles: ['owner'] }) },
    (req: FastifyRequest, reply: FastifyReply) => {
      const payload = exportAll(ctx.db, ctx.clock.now());
      reply
        .header(
          'Content-Disposition',
          `attachment; filename="serai-agenda-${yyyymmdd(ctx.clock.now())}.json"`,
        )
        .type('application/json')
        .send(payload);
    },
  );
}
