/**
 * 鉴权与守卫（docs/05 http/guards.ts、docs/04 §2、docs/01 §5）。
 */

import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { Role } from '@serai-agenda/shared';
import { allowedHosts, allowedOrigins } from '../config.js';
import type { AppCtx } from '../ctx.js';
import { AppError } from '../errors.js';
import { resolveSession, touchSession } from '../auth/sessions.js';
import type { SessionKind } from '../auth/sessions.js';

export type AuthInfo = {
  userId: string;
  role: Role;
  sessionId: string;
  kind: SessionKind;
  client: string | null;
  username: string;
  /** 会话到期时间（Unix 毫秒） */
  expiresAt: number;
};

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthInfo | null;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const SESSION_COOKIE = 'sa_session';

export function sessionCookieToken(req: FastifyRequest): string | null {
  const v = req.cookies?.[SESSION_COOKIE];
  return typeof v === 'string' && v !== '' ? v : null;
}

export function bearerToken(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (typeof h !== 'string') return null;
  const m = /^Bearer\s+(sat_\S+)$/.exec(h.trim());
  return m ? m[1]! : null;
}

export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  ctx: AppCtx,
  maxAgeMs?: number,
): void {
  const ttl = maxAgeMs ?? ctx.config.sessionTtlMs;
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.floor(ttl / 1000)}`,
  ];
  if (ctx.config.cookieSecure) parts.push('Secure');
  reply.header('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(reply: FastifyReply, ctx: AppCtx): void {
  const parts = [`${SESSION_COOKIE}=`, 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0'];
  if (ctx.config.cookieSecure) parts.push('Secure');
  reply.header('Set-Cookie', parts.join('; '));
}

/** Host 不在允许列表 → 421（防 DNS rebinding） */
export function hostGuard(ctx: AppCtx) {
  const hosts = allowedHosts(ctx.config);
  return function onHost(req: FastifyRequest, _reply: FastifyReply, done: (err?: Error) => void): void {
    const host = req.headers.host?.toLowerCase();
    if (host && hosts.has(host)) return done();
    done(new AppError('MisdirectedRequest', 'Host 不在允许列表'));
  };
}

/** Origin（存在时）必须在允许列表：/api/auth/login 单独用 */
export function checkOriginIfPresent(ctx: AppCtx, req: FastifyRequest): void {
  const origin = req.headers.origin;
  if (origin === undefined || origin === '') return;
  if (!allowedOrigins(ctx.config).has(origin)) {
    throw new AppError('Forbidden', 'Origin 不在允许列表');
  }
}

/** cookie 鉴权的非安全方法：Origin ∈ allowedOrigins 且 x-agenda-csrf === '1' */
export function checkCsrf(ctx: AppCtx, req: FastifyRequest): void {
  if (SAFE_METHODS.has(req.method)) return;
  const origin = req.headers.origin;
  if (!origin || !allowedOrigins(ctx.config).has(origin)) {
    throw new AppError('Forbidden', 'CSRF 校验失败：Origin 不在允许列表');
  }
  if (req.headers['x-agenda-csrf'] !== '1') {
    throw new AppError('Forbidden', 'CSRF 校验失败：缺少 X-Agenda-CSRF');
  }
}

/**
 * requireAuth（04 §2）：先 Bearer sat_…，再 cookie sa_session。
 * cookie 会话：非 GET 过 CSRF；通过后 touchSession 滑动续期并重新 Set-Cookie。
 */
export function requireAuth(
  ctx: AppCtx,
  opts?: { roles?: Role[] },
): preHandlerHookHandler {
  return function authPreHandler(req: FastifyRequest, reply: FastifyReply, done: (err?: Error) => void): void {
    const bearer = bearerToken(req);
    if (bearer) {
      const r = resolveSession(ctx.db, ctx.clock, bearer, 'bearer');
      if (r) {
        req.auth = {
          userId: r.user.id,
          role: r.user.role,
          sessionId: r.session.id,
          kind: 'bearer',
          client: r.session.client,
          username: r.user.username,
          expiresAt: r.session.expires_at,
        };
        return finishRole(req, opts, done);
      }
      // bearer 无效时继续尝试 cookie
    }
    const cookie = sessionCookieToken(req);
    if (cookie) {
      const r = resolveSession(ctx.db, ctx.clock, cookie, 'cookie');
      if (r) {
        try {
          checkCsrf(ctx, req);
        } catch (e) {
          return done(e as Error);
        }
        touchSession(ctx.db, ctx.clock, r.session.id, ctx.config.sessionTtlMs);
        setSessionCookie(reply, cookie, ctx);
        req.auth = {
          userId: r.user.id,
          role: r.user.role,
          sessionId: r.session.id,
          kind: 'cookie',
          client: r.session.client,
          username: r.user.username,
          expiresAt: r.session.expires_at,
        };
        return finishRole(req, opts, done);
      }
    }
    done(new AppError('Unauthorized', '未登录或会话已过期'));
  };
}

function finishRole(
  req: FastifyRequest,
  opts: { roles?: Role[] } | undefined,
  done: (err?: Error) => void,
): void {
  const auth = req.auth!;
  if (opts?.roles && !opts.roles.includes(auth.role)) {
    return done(new AppError('Forbidden', '角色不允许'));
  }
  done();
}

/** 路由内取当前鉴权信息（requireAuth 之后必不为 null） */
export function authOf(req: FastifyRequest): AuthInfo {
  if (!req.auth) throw new AppError('Unauthorized', '未登录');
  return req.auth;
}

export function registerGuards(app: FastifyInstance, ctx: AppCtx): void {
  app.addHook('onRequest', hostGuard(ctx));
}
