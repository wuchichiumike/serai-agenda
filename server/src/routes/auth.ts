/**
 * 认证与健康路由（docs/04 §3 认证、docs/05 routes/auth.ts）。
 * 路由只解析参数、调用 auth 模块、序列化结果，不写业务逻辑。
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { todayYmd } from '@serai-agenda/shared';
import type { AppCtx } from '../ctx.js';
import { AppError } from '../errors.js';
import { DUMMY_HASH, verifyPassword } from '../auth/password.js';
import { findUserByUsername, type UserRow } from '../auth/users.js';
import {
  checkLoginAllowed,
  clearLoginFailures,
  recordLoginFailure,
} from '../auth/ratelimit.js';
import {
  createSession,
  deleteSession,
  listSessions,
} from '../auth/sessions.js';
import { clientIp } from '../http/client-ip.js';
import {
  authOf,
  checkOriginIfPresent,
  clearSessionCookie,
  requireAuth,
  setSessionCookie,
} from '../http/guards.js';

const LoginBody = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
});

const TokenBody = LoginBody.extend({
  client: z.string().max(32).optional(),
});

/** 登录共用流程（docs/05 routes/auth.ts 伪代码） */
async function authenticate(
  ctx: AppCtx,
  req: FastifyRequest,
  body: { username: string; password: string },
): Promise<UserRow> {
  const ip = clientIp(req);
  const u = body.username.trim().toLowerCase();
  const gate = checkLoginAllowed(ctx.db, ctx.clock, u, ip);
  if (!gate.ok) {
    throw new AppError('TooManyAttempts', '尝试次数过多', {
      retryAfterSec: gate.retryAfterSec,
    });
  }
  const user = findUserByUsername(ctx.db, u);
  const ok =
    (await verifyPassword(body.password, user?.pw_hash ?? DUMMY_HASH)) &&
    user !== null &&
    user.disabled === 0;
  if (!ok) {
    recordLoginFailure(ctx.db, ctx.clock, u, ip);
    throw new AppError('Unauthorized', '用户名或密码错误');
  }
  clearLoginFailures(ctx.db, u, ip);
  return user;
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppCtx): void {
  app.post('/api/auth/login', (req, reply) => {
    checkOriginIfPresent(ctx, req);
    const body = LoginBody.parse(req.body ?? {});
    return authenticate(ctx, req, body).then((user) => {
      // 只允许 role=owner 走 cookie 登录；agent 账号返回 403（04 §3）
      if (user.role !== 'owner') {
        throw new AppError('Forbidden', 'agent 账号请使用 /api/auth/token');
      }
      const { token } = createSession(ctx.db, ctx.clock, {
        userId: user.id,
        kind: 'cookie',
        ttlMs: ctx.config.sessionTtlMs,
        ip: clientIp(req),
        userAgent: req.headers['user-agent']?.toString().slice(0, 256),
      });
      setSessionCookie(reply, token, ctx);
      return { user: { username: user.username, role: user.role } };
    });
  });

  app.post('/api/auth/token', (req) => {
    checkOriginIfPresent(ctx, req);
    const body = TokenBody.parse(req.body ?? {});
    return authenticate(ctx, req, body).then((user) => {
      const { token, session } = createSession(ctx.db, ctx.clock, {
        userId: user.id,
        kind: 'bearer',
        ttlMs: ctx.config.tokenTtlMs,
        client: body.client,
        ip: clientIp(req),
        userAgent: req.headers['user-agent']?.toString().slice(0, 256),
      });
      return {
        token,
        expiresAt: session.expires_at,
        user: { username: user.username, role: user.role },
      };
    });
  });

  app.post(
    '/api/auth/logout',
    { preHandler: requireAuth(ctx) },
    (req: FastifyRequest, reply: FastifyReply) => {
      const auth = authOf(req);
      deleteSession(ctx.db, auth.sessionId);
      if (auth.kind === 'cookie') clearSessionCookie(reply, ctx);
      reply.code(204).send();
    },
  );

  app.get('/api/auth/me', { preHandler: requireAuth(ctx) }, (req) => {
    const auth = authOf(req);
    return {
      user: { username: auth.username ?? '', role: auth.role },
      session: { kind: auth.kind, expiresAt: auth.expiresAt },
      tz: ctx.config.tzName,
      today: todayYmd(ctx.clock.now(), ctx.config.tzName),
    };
  });

  app.get(
    '/api/auth/sessions',
    { preHandler: requireAuth(ctx, { roles: ['owner'] }) },
    () => listSessions(ctx.db, ctx.clock),
  );

  app.delete(
    '/api/auth/sessions/:id',
    { preHandler: requireAuth(ctx, { roles: ['owner'] }) },
    (req, reply) => {
      const { id } = req.params as { id: string };
      const row = ctx.db.prepare('SELECT id FROM sessions WHERE id = ?').get(id);
      if (!row) throw new AppError('NotFound', '会话不存在');
      deleteSession(ctx.db, id);
      reply.code(204).send();
    },
  );

  app.get('/api/health', () => {
    ctx.db.prepare('SELECT 1').get();
    return { ok: true as const, version: ctx.config.version, db: 'ok' as const };
  });
}
