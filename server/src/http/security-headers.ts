/**
 * 安全响应头（docs/05 http/security-headers.ts、docs/01 §5）。
 * CSP / nosniff / Referrer-Policy；/api/* 加 no-store；
 * Host 是公网域名（非 loopback）时加 HSTS。
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { allowedHosts } from '../config.js';
import type { AppCtx } from '../ctx.js';

export const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "frame-ancestors 'self'",
].join('; ');

const LOOPBACK_HOSTS = new Set([
  '127.0.0.1',
  'localhost',
  '::1',
  '[::1]',
]);

function hostOf(rawHost: string | undefined): string {
  const h = (rawHost ?? '').toLowerCase();
  const colon = h.lastIndexOf(':');
  if (colon > 0 && !h.includes(']')) return h.slice(0, colon); // 去端口
  return h.replace(/^\[|\]$/g, '');
}

export function securityHeaders(ctx: AppCtx) {
  const hosts = allowedHosts(ctx.config);
  return function onSecurityHeaders(
    req: FastifyRequest,
    reply: FastifyReply,
    _payload: unknown,
    done: () => void,
  ): void {
    reply.header('Content-Security-Policy', CSP);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    const host = hostOf(req.headers.host);
    if (!LOOPBACK_HOSTS.has(host) && hosts.has(req.headers.host?.toLowerCase() ?? '')) {
      reply.header('Strict-Transport-Security', 'max-age=15552000');
    }
    if (req.url.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
    }
    done();
  };
}
