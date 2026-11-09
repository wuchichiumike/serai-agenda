/**
 * 网站 agent 路由（docs/04 §3、docs/07）。只限 owner。
 * 回合锁：进程内 Map<conversationId, AbortController>（07 §7），
 * 同一会话并发第二条消息 → 409。
 */

import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { isValidYmd, type AgentStatus, type ConversationBrief } from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { AppError, toErrorBody } from '../errors.js';
import { authOf, requireAuth } from '../http/guards.js';
import { openSse } from '../http/sse.js';
import { runTurn, listChatMessages, MAX_USER_TEXT } from '../agent/runner.js';
import { getPersona } from '../agent/persona.js';
import { applyProposal, discardProposal, listProposals } from '../agent/proposals.js';

const Uuid = z.uuid();
const View = z.object({
  name: z.string().min(1).max(40),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isValidYmd),
});
const MessageBody = z.object({
  text: z.string().min(1).max(MAX_USER_TEXT),
  view: View,
});

export function registerAgentRoutes(app: FastifyInstance, ctx: AppCtx): void {
  const ownerOnly = requireAuth(ctx, { roles: ['owner'] });
  const running = new Map<string, AbortController>();

  app.get('/api/agent/status', { preHandler: ownerOnly }, (): AgentStatus => {
    const llm = ctx.config.llm;
    // persona.name 空串 = 未命名（规则后备模式不参与 persona，status 仍返回 name）
    const name = getPersona(ctx.db).name;
    return llm ? { mode: 'llm', model: llm.model, name } : { mode: 'rules', name };
  });

  app.get('/api/agent/conversations', { preHandler: ownerOnly }, (): ConversationBrief[] => {
    // 归档会话不进列表（docs/04 §网站agent：最近 20 个活跃会话）
    return ctx.db
      .prepare(
        'SELECT id, title, updated_at FROM agent_conversations WHERE archived_at IS NULL ORDER BY updated_at DESC LIMIT 20',
      )
      .all()
      .map((r) => r as { id: string; title: string; updated_at: number })
      .map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at }));
  });

  app.post('/api/agent/conversations', { preHandler: ownerOnly }, (req, reply) => {
    void req;
    const id = randomUUID();
    ctx.db
      .prepare('INSERT INTO agent_conversations(id, created_at, updated_at, title) VALUES (?, ?, ?, ?)')
      .run(id, ctx.clock.now(), ctx.clock.now(), '');
    return reply.code(201).send({ id });
  });

  app.get('/api/agent/conversations/:id', { preHandler: ownerOnly }, (req) => {
    const params = z.object({ id: Uuid }).parse(req.params);
    const row = ctx.db
      .prepare('SELECT archived_at FROM agent_conversations WHERE id = ?')
      .get(params.id) as { archived_at: number | null } | undefined;
    if (!row) throw new AppError('NotFound', '会话不存在');
    // 归档会话 7 天内仍可读（超期由 purge 物理删，读到时只剩 404）
    return {
      id: params.id,
      archived: row.archived_at !== null,
      messages: listChatMessages(ctx.db, params.id),
      proposals: listProposals(ctx.db, params.id),
    };
  });

  app.post(
    '/api/agent/conversations/:id/archive',
    { preHandler: ownerOnly },
    (req, reply) => {
      const params = z.object({ id: Uuid }).parse(req.params);
      const row = ctx.db
        .prepare('SELECT archived_at FROM agent_conversations WHERE id = ?')
        .get(params.id) as { archived_at: number | null } | undefined;
      if (!row) throw new AppError('NotFound', '会话不存在');
      // 幂等：已归档保持原时间戳，一律 204
      if (row.archived_at === null)
        ctx.db
          .prepare('UPDATE agent_conversations SET archived_at = ? WHERE id = ?')
          .run(ctx.clock.now(), params.id);
      return reply.code(204).send();
    },
  );

  app.post(
    '/api/agent/conversations/:id/messages',
    { preHandler: ownerOnly },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const params = z.object({ id: Uuid }).parse(req.params);
      const body = MessageBody.parse(req.body ?? {});
      if (running.has(params.id)) {
        return reply
          .code(409)
          .send({
            error: { code: 'Conflict', message: '这个会话上一个回合还在执行' },
          });
      }
      const controller = new AbortController();
      running.set(params.id, controller);
      const sse = openSse(reply);
      sse.onClose(() => controller.abort());
      try {
        await runTurn(
          ctx,
          {
            conversationId: params.id,
            text: body.text,
            view: body.view,
            userId: authOf(req).userId,
          },
          sse,
          controller.signal,
        );
      } catch (e) {
        if (!controller.signal.aborted) {
          const { body: errBody } = toErrorBody(e);
          sse.send('error', {
            code: errBody.error.code,
            message: errBody.error.message,
          });
        }
      } finally {
        running.delete(params.id);
        sse.close();
      }
    },
  );

  app.post('/api/agent/proposals/:id/apply', { preHandler: ownerOnly }, (req) => {
    const params = z.object({ id: Uuid }).parse(req.params);
    return applyProposal(ctx, params.id, authOf(req));
  });

  app.post('/api/agent/proposals/:id/discard', { preHandler: ownerOnly }, (req, reply) => {
    const params = z.object({ id: Uuid }).parse(req.params);
    discardProposal(ctx, params.id);
    return reply.code(204).send();
  });
}
