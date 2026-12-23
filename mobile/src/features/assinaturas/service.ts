import { api, ApiError, type Query, type RequestOptions } from '@/lib/api';

/**
 * Chamadas da assinatura digital. As recusas chegam com a marca do serviço de assinaturas e com termos dele: aqui cada
 * código vira um texto do app, e tudo o que mostra o erro (telas e avisos) já o recebe pronto.
 */

const PROVIDER = /od[\s-]?sign/i;
const PAUSED = 'As assinaturas estão pausadas. Um administrador precisa refazer a conexão pelo computador.';

const MESSAGES: Record<string, string> = {
  FEATURE_DISABLED: 'A assinatura digital não está disponível para o seu escritório.',
  ODSIGN_NOT_CONNECTED: 'A assinatura digital ainda não foi ativada no escritório. Fale com o administrador.',
  ODSIGN_RECONNECT_REQUIRED: PAUSED,
  ODSIGN_UNAUTHORIZED: PAUSED,
  ODSIGN_ACCOUNT_INACTIVE:
    'As assinaturas estão pausadas no momento. Fale com o administrador do escritório.',
  ODSIGN_FORBIDDEN: 'Esta operação não está disponível para o escritório.',
  ODSIGN_NOT_FOUND: 'Envelope não encontrado.',
  ODSIGN_ENVELOPE_NOT_FOUND: 'Envelope não encontrado.',
  ODSIGN_VALIDATION: 'Revise os dados do envelope e tente de novo.',
  ODSIGN_RATE_LIMITED: 'Muitas solicitações em pouco tempo. Tente de novo em instantes.',
  ODSIGN_UNAVAILABLE: 'O serviço de assinaturas não respondeu. Tente novamente em instantes.',
  ODSIGN_TIMEOUT: 'O serviço de assinaturas não respondeu a tempo. Atualize a lista antes de tentar de novo.',
  ODSIGN_OAUTH_UNAVAILABLE: 'A assinatura digital está indisponível no momento. Fale com o suporte.',
  ODSIGN_DELETE_IN_PROGRESS:
    'Envelopes em curso precisam ser anulados antes de sair do Orvya. Informe o motivo da anulação.',
};

/** Texto vindo do serviço, sem a marca dele; `null` quando ela aparece. */
export const withoutProvider = (text: string | null | undefined) =>
  text && !PROVIDER.test(text) ? text : null;

/** O mesmo erro, com o texto do app. `missing` é o texto do 404, que nos arquivos não fala do envelope. */
export function neutralError(error: unknown, missing?: string): unknown {
  if (!(error instanceof ApiError)) return error;
  const { status, code, details, requestId } = error;
  const pending = details?.fieldErrors?.map((field) => withoutProvider(field.message)).find(Boolean);
  const message =
    (code === 'ODSIGN_NOT_FOUND' && missing) ||
    (code === 'ODSIGN_VALIDATION' && pending) ||
    MESSAGES[code] ||
    withoutProvider(error.message) ||
    MESSAGES.ODSIGN_UNAVAILABLE;
  // Só os erros de campo do próprio Orvya voltam ao formulário.
  return new ApiError(status, code, message, code.startsWith('ODSIGN_') ? undefined : details, requestId);
}

const neutral = <T>(request: Promise<T>): Promise<T> =>
  request.catch((error: unknown) => {
    throw neutralError(error);
  });

/** O servidor consulta o serviço na hora, com até três tentativas de 20 segundos; enviar e anular levam até 60. */
const TIMEOUT = 75_000;

export const signatures = {
  get: <T>(path: string, query?: Query, options?: Omit<RequestOptions, 'query'>) =>
    neutral(api.get<T>(`/odsign${path}`, query, { timeout: TIMEOUT, ...options })),
  post: <T>(path: string, body?: unknown) =>
    neutral(api.post<T>(`/odsign${path}`, body, { timeout: TIMEOUT })),
  patch: <T>(path: string, body: unknown) =>
    neutral(api.patch<T>(`/odsign${path}`, body, { timeout: TIMEOUT })),
  del: <T>(path: string, body?: unknown) => neutral(api.del<T>(`/odsign${path}`, body, { timeout: TIMEOUT })),
};
