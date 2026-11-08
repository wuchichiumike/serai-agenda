/**
 * 客户端 IP（docs/05 http/client-ip.ts、docs/01 §5）。
 * 只有 socket 地址是 loopback 时才信任 CF-Connecting-IP / X-Forwarded-For
 * （两条入口都在本机终止 TLS 后反代到 loopback）。
 */

import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';

function firstHeader(v: string | string[] | undefined): string {
  const s = Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
  return s.split(',')[0]!.trim();
}

function normalize(ip: string): string {
  // Node 的 socket 地址常带 IPv4-mapped 前缀
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

export function clientIp(req: FastifyRequest): string {
  const socket = normalize(req.socket.remoteAddress ?? '');
  const isLoopback = socket === '127.0.0.1' || socket === '::1' || socket.startsWith('127.');
  if (isLoopback) {
    for (const raw of [
      firstHeader(req.headers['cf-connecting-ip']),
      firstHeader(req.headers['x-forwarded-for']),
    ]) {
      const ip = normalize(raw);
      if (ip !== '' && isIP(ip) !== 0) return ip;
    }
  }
  return socket === '' ? 'unknown' : socket;
}
