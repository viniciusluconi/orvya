import type { Violation } from './spec';
/** Erro HTTP do agente → `{ error: { code, message, details } }`. */
export class AgentError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const E = {
  badRequest: (message = 'Requisição inválida.', details?: Record<string, unknown>) => new AgentError(400, 'BAD_REQUEST', message, details),
  auth: (code: string, message: string) => new AgentError(401, code, message),
  notAllowed: (message = 'Operação não permitida pela allowlist do agente.', details?: Record<string, unknown>) => new AgentError(403, 'NOT_ALLOWED', message, details),
  notFound: (message = 'Recurso não encontrado.') => new AgentError(404, 'NOT_FOUND', message),
  conflict: (code: string, message: string, details?: Record<string, unknown>) => new AgentError(409, code, message, details),
  tooLarge: (message = 'Conteúdo maior que o permitido.') => new AgentError(413, 'PAYLOAD_TOO_LARGE', message),
  invalid: (message: string, details?: Record<string, unknown>) => new AgentError(422, 'VALIDATION_ERROR', message, details),
  spec: (violations: Violation[]) =>
    new AgentError(422, 'SPEC_INVALID', 'A especificação contém configurações não permitidas.', { violations }),
  protected: (message: string, code = 'RESOURCE_PROTECTED') => new AgentError(423, code, message),
  confirm: (message: string, details?: Record<string, unknown>) => new AgentError(428, 'CONFIRMATION_REQUIRED', message, details),
  rate: (code = 'RATE_LIMITED', message = 'Muitas requisições. Aguarde e tente novamente.') => new AgentError(429, code, message),
  docker: (message = 'O Docker não está acessível pelo proxy.') => new AgentError(502, 'DOCKER_UNAVAILABLE', message),
  timeout: (message = 'Tempo limite excedido.') => new AgentError(504, 'TIMEOUT', message),
};
