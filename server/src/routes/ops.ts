/**
 * 写入路由（docs/04 §3 写入、docs/05 routes/ops.ts）。
 * source 由服务端按凭据决定，客户端不能指定：
 * cookie → web；bearer client==='dsh' → dsh；其它 bearer → api。
 * （提案应用 → web-agent 在 Phase 4 的 agent 路由里。）
 */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MAX_OPS_PER_CHANGE, opsSchemaSnapshot, type ApplyOpsResponse, type OpsSchemaResponse } from '@serai-agenda/shared';
import type { Source } from '../ctx.js';
import { applyOps } from '../domain/apply.js';
import { previewOps } from '../domain/preview.js';
import { requireAuth, authOf, type AuthInfo } from '../http/guards.js';
import type { AppCtx } from '../ctx.js';

const Body = z.object({
  ops: z.array(z.unknown()).min(1).max(MAX_OPS_PER_CHANGE),
  summary: z.string().max(500).optional(),
  coalesceKey: z.string().max(200).optional(),
  dryRun: z.boolean().optional(),
});

export function sourceOfAuth(auth: AuthInfo): Source {
  if (auth.kind === 'cookie') return 'web';
  return auth.client === 'dsh' ? 'dsh' : 'api';
}

export function registerOpsRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.post('/api/ops', { preHandler: requireAuth(ctx) }, (req): ApplyOpsResponse => {
    const body = Body.parse(req.body ?? {});
    const auth = authOf(req);
    if (body.dryRun) {
      return {
        changeId: null,
        noop: false,
        scopes: [],
        summary: '',
        created: {},
        preview: previewOps(ctx, body.ops),
      };
    }
    const r = applyOps(ctx, body.ops, {
      userId: auth.userId,
      sessionId: auth.sessionId,
      source: sourceOfAuth(auth),
      summary: body.summary,
      coalesceKey: body.coalesceKey,
    });
    return r;
  });

  // [DefectFix-DG4] 运行时能力端点（sol-D D2 安装快照漂移）：
  // 插件启动时拉取服务端 schema 快照（指纹 + 派生速查表）做版本自检与说明面同步。
  // 只读；所有已登录角色（web cookie / dsh / agent bearer）可访问，未登录 401（requireAuth）。
  app.get('/api/ops/schema', { preHandler: requireAuth(ctx) }, (): OpsSchemaResponse => {
    return opsSchemaSnapshot();
  });
}
