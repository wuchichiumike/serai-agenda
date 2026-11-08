/**
 * 业务错误（docs/05 errors.ts）。HTTP 层用 toErrorBody 统一转成 04 §1 的格式。
 */

import { ZodError } from 'zod';

export type ErrorCode =
  | 'ValidationError'
  | 'Unauthorized'
  | 'Forbidden'
  | 'NotFound'
  | 'Conflict'
  | 'UndoConflict'
  | 'ProposalStale'
  | 'TooManyAttempts'
  | 'MisdirectedRequest'
  | 'LlmUnavailable'
  | 'Internal';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }
}

export const httpStatus: Record<ErrorCode, number> = {
  ValidationError: 400,
  Unauthorized: 401,
  Forbidden: 403,
  NotFound: 404,
  Conflict: 409,
  UndoConflict: 409,
  ProposalStale: 409,
  TooManyAttempts: 429,
  MisdirectedRequest: 421,
  LlmUnavailable: 503,
  Internal: 500,
};

export type ErrorBody = {
  error: { code: ErrorCode; message: string; details?: unknown };
};

export function toErrorBody(e: unknown): { status: number; body: ErrorBody } {
  if (e instanceof AppError) {
    return {
      status: httpStatus[e.code],
      body: {
        error:
          e.details === undefined
            ? { code: e.code, message: e.message }
            : { code: e.code, message: e.message, details: e.details },
      },
    };
  }
  if (e instanceof ZodError) {
    return {
      status: httpStatus.ValidationError,
      body: {
        error: {
          code: 'ValidationError',
          message: '校验失败',
          details: {
            issues: e.issues.map((i) => ({
              path: i.path,
              message: i.message,
              code: i.code,
            })),
          },
        },
      },
    };
  }
  return {
    status: httpStatus.Internal,
    body: { error: { code: 'Internal', message: '服务器内部错误' } },
  };
}
