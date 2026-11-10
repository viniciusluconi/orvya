import type { FieldError } from '@orvya/shared';
import { VALIDATION_MESSAGE } from '@orvya/shared';

// Erro de domínio → envelope `{ error: { code, message, details, requestId } }` (doc 04 §B.1).
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const Errors = {
  notFound: (message = 'Registro não encontrado.', code = 'NOT_FOUND') => new AppError(404, code, message),
  forbidden: (message = 'Você não tem permissão para esta ação.', code = 'FORBIDDEN') => new AppError(403, code, message),
  unauthenticated: (message = 'Sua sessão expirou. Entre novamente.') => new AppError(401, 'UNAUTHENTICATED', message),
  conflict: (code: string, message: string, details?: Record<string, unknown>) => new AppError(409, code, message, details),
  rule: (code: string, message: string, details?: Record<string, unknown>) => new AppError(422, code, message, details),
  validation: (fieldErrors: FieldError[], message = VALIDATION_MESSAGE) =>
    new AppError(422, 'VALIDATION_ERROR', message, { fieldErrors }),
  field: (path: string, message: string) => new AppError(422, 'VALIDATION_ERROR', VALIDATION_MESSAGE, { fieldErrors: [{ path, message }] }),
  planLimit: (message = 'Limite do plano atingido. Faça o upgrade do seu plano.', details?: Record<string, unknown>) =>
    new AppError(402, 'PLAN_LIMIT_REACHED', message, details),
  rateLimited: (message = 'Muitas tentativas. Aguarde e tente novamente.') => new AppError(429, 'RATE_LIMITED', message),
  upstream: (message: string, details?: Record<string, unknown>) => new AppError(502, 'UPSTREAM_ERROR', message, details),
};
