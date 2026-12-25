import {
  GENERIC_ERROR_MESSAGE,
  UPLOAD_TOO_LARGE_MESSAGE,
  type ApiErrorBody,
  type FieldError,
} from '@orvya/shared';

/** Erro devolvido pela API, no envelope único do servidor. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: { fieldErrors?: FieldError[]; [k: string]: unknown },
    public requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  /** Mensagens por campo, para os formulários. */
  get fieldErrors(): Record<string, string> {
    return Object.fromEntries((this.details?.fieldErrors ?? []).map((f) => [f.path, f.message]));
  }
}

/** Sem resposta do servidor: aparelho sem internet, servidor fora do alcance ou demora além do limite. */
export class NetworkError extends Error {
  constructor(
    public timedOut = false,
    /** O pedido pode ter chegado ao servidor antes de a conexão cair. */
    public maybeSaved = timedOut,
  ) {
    super(NETWORK_MESSAGE);
    this.name = 'NetworkError';
  }
}

/** Falha do lado do Google ou da Apple, antes de chegar ao servidor do Orvya. */
export class ProviderError extends Error {}

/** Resposta de antes de uma troca de escritório ou de conta: quem pediu não existe mais, e nada deve ser mostrado. */
export class StaleSessionError extends Error {
  constructor() {
    super('Contexto alterado');
    this.name = 'StaleSessionError';
  }
}

export const NETWORK_MESSAGE = 'Sem conexão com o servidor. Verifique sua internet e tente novamente.';
const UNAVAILABLE_MESSAGE = 'O servidor está indisponível no momento. Tente novamente em instantes.';
const MAINTENANCE_MESSAGE = 'O Orvya está em manutenção. Aguarde alguns instantes e tente novamente.';

/**
 * Textos do app no lugar dos do servidor, que falam de assinatura, página, aba ou banco de dados: no app não há venda
 * de plano, e esses termos não fazem sentido no telefone.
 */
const MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Sua sessão terminou. Entre de novo para continuar.',
  CSRF_INVALID: GENERIC_ERROR_MESSAGE,
  TENANT_BLOCKED:
    'O acesso a este escritório está temporariamente suspenso. Procure o administrador do escritório.',
  TENANT_READ_ONLY: 'O escritório está em modo somente leitura. No momento, só é possível consultar.',
  FEATURE_DISABLED: 'Esta função não está disponível para o seu escritório.',
  PLAN_LIMIT_REACHED: 'O escritório atingiu o limite desta função. Fale com o administrador.',
  SESSION_CONTEXT_CHANGED: 'Seu acesso mudou. Atualizamos os dados do escritório.',
  DATABASE_MAINTENANCE: MAINTENANCE_MESSAGE,
  DATABASE_CONTROL_UNAVAILABLE: UNAVAILABLE_MESSAGE,
  DATABASE_BUSY: UNAVAILABLE_MESSAGE,
  SERVICE_UNAVAILABLE: UNAVAILABLE_MESSAGE,
  RATE_LIMIT_UNAVAILABLE: UNAVAILABLE_MESSAGE,
  INSTALL_REQUIRED: UNAVAILABLE_MESSAGE,
  PAYLOAD_TOO_LARGE: UPLOAD_TOO_LARGE_MESSAGE,
};

/** Mensagem para a pessoa a partir de qualquer erro, sem detalhes técnicos. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (MESSAGES[error.code]) return MESSAGES[error.code];
    if (error.code === 'HTTP_ERROR')
      return error.status >= 502 && error.status <= 504 ? UNAVAILABLE_MESSAGE : GENERIC_ERROR_MESSAGE;
    // Quem mostra o erro num aviso não tem campo para apontar: vale o motivo do primeiro, e não "Revise os campos".
    if (error.code === 'VALIDATION_ERROR') return error.details?.fieldErrors?.[0]?.message ?? error.message;
    return error.message;
  }
  if (error instanceof NetworkError) return NETWORK_MESSAGE;
  return GENERIC_ERROR_MESSAGE;
}

export const isOffline = (error: unknown): error is NetworkError => error instanceof NetworkError;
/**
 * Erro de um cadastro novo. O servidor não reconhece a repetição: quando a resposta não chega, o registro pode ter sido
 * gravado, e enviar de novo criaria outro igual. A pessoa confere antes de tentar outra vez.
 */
export const unconfirmed = (error: unknown): unknown =>
  isOffline(error) && error.maybeSaved
    ? new ApiError(
        0,
        'UNCONFIRMED',
        'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
      )
    : error;
export const isStale = (error: unknown): error is StaleSessionError => error instanceof StaleSessionError;
export const isNotFound = (error: unknown): error is ApiError =>
  error instanceof ApiError && error.status === 404;

/** Erro a partir da resposta. O 413 do servidor de arquivos e o 502 a 504 chegam sem o envelope. */
export function apiErrorFrom(status: number, body: unknown, requestId?: string | null): ApiError {
  const envelope = (body as ApiErrorBody | null)?.error;
  return new ApiError(
    status,
    envelope?.code ?? (status === 413 ? 'PAYLOAD_TOO_LARGE' : 'HTTP_ERROR'),
    envelope?.message ?? (status === 413 ? UPLOAD_TOO_LARGE_MESSAGE : GENERIC_ERROR_MESSAGE),
    envelope?.details,
    envelope?.requestId ?? requestId ?? undefined,
  );
}
