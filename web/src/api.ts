/**
 * fetch 封装（docs/06 §3）。
 * - 全部请求 credentials: 'same-origin'；非 GET 带 X-Agenda-CSRF: 1。
 * - 路径用相对形式（D12：同一份构建可挂根路径 / dsh 代理子路径）；
 *   调用方写 '/api/...' 或 'api/...' 都接受。
 * - 401 派发全局事件 `agenda:unauthorized`（main.ts 监听后切到登录页）。
 */

import type { ApiError as ApiErrorBody } from '@serai-agenda/shared/views';
import { t } from './i18n/index.js';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const UNAUTHORIZED_EVENT = 'agenda:unauthorized';

function resolve(path: string): string {
  return path.replace(/^\/+/, '');
}

function emitUnauthorized(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  }
}

async function request<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
  opts: { keepalive?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  const init: RequestInit = { method, credentials: 'same-origin', headers };
  if (method !== 'GET') {
    headers['X-Agenda-CSRF'] = '1';
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body ?? null);
    if (body === undefined) delete headers['Content-Type'];
  }
  if (opts.keepalive) init.keepalive = true;

  let res: Response;
  try {
    res = await fetch(resolve(path), init);
  } catch {
    throw new ApiError('Network', 0, t('api.network'));
  }
  if (res.status === 401) {
    emitUnauthorized();
    throw new ApiError('Unauthorized', 401, t('api.unauthorized'));
  }
  if (res.status === 204) return undefined as T;

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* 非 JSON 响应 */
  }
  if (!res.ok) {
    const e = (data as ApiErrorBody | null)?.error;
    throw new ApiError(
      e?.code ?? 'Internal',
      res.status,
      e?.message ?? t('api.requestFailed', { status: res.status }),
      (e?.details ?? {}) as Record<string, unknown>,
    );
  }
  return data as T;
}

export async function get<T>(path: string): Promise<T> {
  return request<T>('GET', path);
}

export async function post<T>(
  path: string,
  body?: unknown,
  opts: { keepalive?: boolean } = {},
): Promise<T> {
  return request<T>('POST', path, body, opts);
}

export async function del(path: string): Promise<void> {
  await request<void>('DELETE', path);
}

/** POST 后直接拿 Response（SSE 流式，Phase 4 chat 使用；不能用 EventSource，它只支持 GET） */
export async function postStream(
  path: string,
  body: unknown,
): Promise<Response> {
  const res = await fetch(resolve(path), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Agenda-CSRF': '1' },
    body: JSON.stringify(body),
  });
  if (res.status === 401) {
    emitUnauthorized();
    throw new ApiError('Unauthorized', 401, t('api.unauthorized'));
  }
  if (!res.ok) {
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      /* ignore */
    }
    const e = (data as ApiErrorBody | null)?.error;
    throw new ApiError(
      e?.code ?? 'Internal',
      res.status,
      e?.message ?? t('api.requestFailed', { status: res.status }),
      (e?.details ?? {}) as Record<string, unknown>,
    );
  }
  return res;
}
