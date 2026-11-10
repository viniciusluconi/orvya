import { GENERIC_ERROR_MESSAGE, VALIDATION_MESSAGE } from '@orvya/shared/errors';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export interface ErrorBody {
  code: string;
  message: string;
  details: Record<string, unknown> | null;
}

/**
 * Mapeia as exceções para o envelope `{ error: { code, message, details } }`, como o `AllExceptionsFilter` do original.
 * Reconhece os tipos pela forma, para este caminho não carregar Prisma ou Zod no início do processo.
 */
export function toErrorResponse(error: unknown): { status: number; error: ErrorBody } {
  const e = error as { name?: string; constructor?: { name?: string }; status?: unknown; code?: unknown; message?: string; details?: Record<string, unknown>; issues?: { path: (string | number)[]; message: string }[]; meta?: { target?: unknown } };
  if (e?.name === 'ZodError' && Array.isArray(e.issues)) {
    return {
      status: 422,
      error: { code: 'VALIDATION_ERROR', message: VALIDATION_MESSAGE, details: { fieldErrors: e.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) } },
    };
  }
  if (typeof e?.status === 'number' && typeof e?.code === 'string') {
    return { status: e.status, error: { code: e.code, message: e.message ?? GENERIC_ERROR_MESSAGE, details: e.details ?? null } };
  }
  if (e?.constructor?.name === 'PrismaClientKnownRequestError') {
    if (e.code === 'P2025') return { status: 404, error: { code: 'NOT_FOUND', message: 'Registro não encontrado.', details: null } };
    if (e.code === 'P2002') return { status: 409, error: { code: 'CONFLICT', message: 'Já existe um registro com estes dados.', details: { target: e.meta?.target } } };
    if (e.code === 'P2003') return { status: 409, error: { code: 'IN_USE', message: 'Este registro está vinculado a outros dados e não pode ser removido.', details: null } };
    if (e.code === 'P2024' || e.code === 'P2028') return { status: 503, error: { code: 'DATABASE_BUSY', message: 'O sistema está sobrecarregado. Tente novamente em instantes.', details: null } };
  }
  console.error(error instanceof Error ? error.stack : String(error));
  return { status: 500, error: { code: 'INTERNAL', message: GENERIC_ERROR_MESSAGE, details: null } };
}
