/**
 * AgendaClient：SerAI Agenda 的 HTTP 客户端（docs/08 §3）。
 *
 * - bearer token 只缓存在内存里，不写盘；剩余不足 5 分钟时重新换取。
 * - 401：清掉 token，重新登录一次并重试一次；再 401 抛错。
 * - 429：直接抛错并给出 retryAfterSec，不自动重试。
 * - 服务端错误统一转换为 AgendaError(code, message, details)。
 * - baseUrl 以凭证文件里的 AGENDA_BASE_URL 优先，其次 config.baseUrl。
 */

import type { ApiError, TokenResponse } from '@serai-agenda/shared';
import type { Config } from './config.js';
import { loadCredentials, type Credentials } from './credentials.js';

export class AgendaError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AgendaError';
  }
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
  text(): Promise<string>;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
}>;

const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;

export class AgendaClient {
  private readonly config: Config;
  private readonly fetchImpl: FetchLike;
  private credentials: Credentials | undefined;
  private token: string | null = null;
  private tokenExpiresAt = 0;
  private tokenPromise: Promise<string> | null = null;

  constructor(config: Config, fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  /** 凭证文件里的 baseUrl 优先，其次 config.baseUrl。 */
  get baseUrl(): string {
    return this.getCredentials().baseUrl ?? this.config.baseUrl;
  }

  private getCredentials(): Credentials {
    this.credentials ??= loadCredentials(this.config.credentialsFile);
    return this.credentials;
  }

  /** 测试注入用：替换缓存的 token（integration 冒烟/单测）。 */
  setTokenForTest(token: string | null, expiresAt = 0): void {
    this.token = token;
    this.tokenExpiresAt = expiresAt;
  }

  get<T>(path: string, signal?: AbortSignal): Promise<T> {
    return this.request<T>('GET', path, undefined, signal);
  }

  post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    return this.request<T>('POST', path, body, signal);
  }

  /** 当前可用的 agent token（面板反代注入 Authorization 用）。 */
  async getToken(signal?: AbortSignal): Promise<string> {
    return this.ensureToken(signal);
  }

  private async ensureToken(signal?: AbortSignal): Promise<string> {
    if (this.token !== null && this.tokenExpiresAt - Date.now() > TOKEN_REFRESH_MARGIN_MS) {
      return this.token;
    }
    // 并发调用共享同一次换 token 请求
    this.tokenPromise ??= this.acquireToken(signal).finally(() => {
      this.tokenPromise = null;
    });
    return this.tokenPromise;
  }

  private async acquireToken(signal?: AbortSignal): Promise<string> {
    const creds = this.getCredentials();
    const res = await this.fetchImpl(`${this.baseUrl}/api/auth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: creds.username,
        password: creds.password,
        client: 'dsh',
      }),
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!res.ok) {
      throw await this.toError(res);
    }
    const data = (await res.json()) as TokenResponse;
    this.token = data.token;
    this.tokenExpiresAt = data.expiresAt;
    return data.token;
  }

  private async toError(res: {
    status: number;
    json(): Promise<unknown>;
    text(): Promise<string>;
  }): Promise<AgendaError> {
    let code = 'Internal';
    let message = `HTTP ${res.status}`;
    let details: Record<string, unknown> | undefined;
    try {
      const body = (await res.json()) as ApiError;
      if (body && typeof body === 'object' && body.error) {
        code = body.error.code;
        message = body.error.message;
        details = body.error.details;
      }
    } catch {
      message = (await res.text().catch(() => '')).slice(0, 200) || message;
    }
    if (res.status === 429) {
      const retry = details?.['retryAfterSec'];
      const suffix = typeof retry === 'number' ? `（请 ${retry} 秒后重试）` : '';
      return new AgendaError(code, `${message}${suffix}`, details);
    }
    return new AgendaError(code, message, details);
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    retried = false,
  ): Promise<T> {
    const token = await this.ensureToken(signal);
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(signal !== undefined ? { signal } : {}),
    });
    if (res.status === 401 && !retried) {
      // token 可能已在服务端被吊销：清掉后重新换一次，只重试一次
      this.token = null;
      this.tokenExpiresAt = 0;
      return this.request<T>(method, path, body, signal, true);
    }
    if (!res.ok) {
      throw await this.toError(res);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
}
