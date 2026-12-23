import { ApiError, errorMessage } from '@/lib/errors';
import { cleanNotice, isTechnical } from './cleanText';

export const READ_ONLY = 'O escritório está em modo somente leitura.';
export const LIMIT_REACHED =
  'O limite de uso do Assistente deste mês foi atingido. Ele volta no dia 1º do próximo mês.';
export const NO_ANSWER = 'O Assistente não conseguiu responder agora.';
const TRY_AGAIN = `${NO_ANSWER} Tente de novo.`;

/** Textos do app por código: os do servidor falam de plano, de configurações do web e do fornecedor. */
const BY_CODE: Record<string, string> = {
  CAPTAIN_UNAVAILABLE: 'O Assistente não está disponível para o seu escritório.',
  CAPTAIN_FEATURE_OFF: 'Esta função do Assistente está desligada no seu escritório.',
  CAPTAIN_NOT_READY: 'O Assistente está indisponível no momento. Tente mais tarde.',
  PLAN_LIMIT_REACHED: LIMIT_REACHED,
  UPSTREAM_ERROR: TRY_AGAIN,
  PAYLOAD_TOO_LARGE: 'Os anexos são grandes demais. Envie arquivos menores.',
  TENANT_READ_ONLY: READ_ONLY,
};

/** Mensagem para a pessoa quando um pedido ao Assistente é recusado ou falha. */
export function assistantError(error: unknown): string {
  if (!(error instanceof ApiError)) return errorMessage(error);
  if (BY_CODE[error.code]) return BY_CODE[error.code];
  const message = cleanNotice(errorMessage(error));
  return isTechnical(message) ? TRY_AGAIN : message;
}

/** Falha no meio da resposta: vale o código, porque a mensagem que vem junto pode citar o fornecedor. */
export function streamError(code: string | null | undefined): string {
  if (code === 'RATE_LIMITED')
    return 'O Assistente está com muitos pedidos agora. Tente de novo em alguns minutos.';
  return (code && BY_CODE[code]) || TRY_AGAIN;
}
