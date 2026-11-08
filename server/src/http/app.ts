/**
 * Fastify 应用装配（docs/05 http/app.ts）。
 * 注册顺序：@fastify/cookie → onRequest hostGuard → onSend securityHeaders →
 * routes/*（static 放最后）。日志经 pino 转发到 ctx.log，redact 掉凭据头。
 */

import { Writable } from 'node:stream';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import pino from 'pino';
import type { AppCtx } from '../ctx.js';
import { AppError, toErrorBody } from '../errors.js';
import { hostGuard } from './guards.js';
import { securityHeaders } from './security-headers.js';
import { registerAuthRoutes } from '../routes/auth.js';
import { registerReadRoutes } from '../routes/read.js';
import { registerOpsRoutes } from '../routes/ops.js';
import { registerChangesRoutes } from '../routes/changes.js';
import { registerEventsRoutes } from '../routes/events.js';
import { registerExportRoutes } from '../routes/export.js';
import { registerAgentRoutes } from '../routes/agent.js';
import { registerStaticRoutes } from '../routes/static.js';

export async function buildApp(ctx: AppCtx): Promise<FastifyInstance> {
  const logStream = new Writable({
    write(chunk: Buffer | string, _enc, cb) {
      const line = String(chunk);
      ctx.log.info(line.endsWith('\n') ? line.slice(0, -1) : line);
      cb();
    },
  });
  const logger = pino(
    {
      level: ctx.config.logLevel,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
      ],
      base: undefined, // 不带 pid/hostname，测试快照更干净
    },
    logStream,
  );

  const app = Fastify({
    loggerInstance: logger as FastifyBaseLogger,
    trustProxy: false,
    bodyLimit: 1_000_000,
  });

  app.decorateRequest('auth', null);

  await app.register(cookie);
  app.addHook('onRequest', hostGuard(ctx));
  app.addHook('onSend', securityHeaders(ctx));

  app.setErrorHandler((e, req, reply) => {
    if (!(e instanceof AppError) && !(e as { name?: string }).name?.startsWith('ZodError')) {
      const status = (e as { statusCode?: number }).statusCode;
      // Fastify 自身的 4xx（body 解析失败、413 等）转成统一格式
      if (typeof status === 'number' && status >= 400 && status < 500) {
        return reply
          .code(status)
          .send({
            error: {
              code: status === 413 ? 'ValidationError' : 'ValidationError',
              message: '请求格式不正确',
            },
          });
      }
      ctx.log.error('unhandled error', {
        message: e instanceof Error ? e.message : String(e),
        url: req.url,
      });
    }
    const { status: s, body } = toErrorBody(e);
    reply.code(s).send(body);
  });

  // notFound 处理由 routes/static.ts 注册（含 /api/* JSON 404 与 index.html 回退）

  registerAuthRoutes(app, ctx);
  registerReadRoutes(app, ctx);
  registerOpsRoutes(app, ctx);
  registerChangesRoutes(app, ctx);
  registerEventsRoutes(app, ctx);
  registerExportRoutes(app, ctx);
  registerAgentRoutes(app, ctx);
  registerStaticRoutes(app, ctx);

  return app;
}
