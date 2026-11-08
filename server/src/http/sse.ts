/**
 * SSE（docs/05 http/sse.ts）。reply.hijack() 后直接写 reply.raw。
 * 每 25 秒一次 `: ping` 注释保活（Cloudflare 会缓冲无流量连接，保活必须保留）。
 */

import type { FastifyReply } from 'fastify';

export type SseStream = {
  send(event: string, data: unknown): void;
  comment(text: string): void;
  close(): void;
  onClose(fn: () => void): void;
};

const PING_INTERVAL_MS = 25_000;

export function openSse(reply: FastifyReply): SseStream {
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  reply.raw.flushHeaders?.();

  const closeHandlers: (() => void)[] = [];
  let closed = false;

  const timer = setInterval(() => {
    try {
      reply.raw.write(': ping\n\n');
    } catch {
      cleanup();
    }
  }, PING_INTERVAL_MS);
  timer.unref?.();

  function cleanup(): void {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    for (const fn of closeHandlers) {
      try {
        fn();
      } catch {
        /* 清理回调不影响连接关闭 */
      }
    }
  }

  // 断连检测必须挂在响应流上：Node ≥16 的 IncomingMessage 在请求体读完
  // 就发 'close'（不是连接关闭），挂 req.raw 会把长回合（LLM）提前杀死。
  // ServerResponse 的 'close' 在连接终止（客户端断开或 end）时触发。
  reply.raw.on('close', cleanup);

  return {
    send(event: string, data: unknown): void {
      if (closed) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    comment(text: string): void {
      if (closed) return;
      reply.raw.write(`: ${text}\n\n`);
    },
    close(): void {
      cleanup();
      try {
        reply.raw.end();
      } catch {
        /* 已断开 */
      }
    },
    onClose(fn: () => void): void {
      if (closed) fn();
      else closeHandlers.push(fn);
    },
  };
}
