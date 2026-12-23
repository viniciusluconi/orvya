import { neutralError } from '@/features/financeiro/charges';
import { api, type Query } from '@/lib/api';
import { ApiError } from '@/lib/errors';

/** Estas rotas consultam o serviço de cobrança da conta, e a primeira leitura pode passar de um minuto. */
const TIMEOUT = 100_000;

const BY_CODE: Record<string, string> = {
  CHARGE_UNSUPPORTED: 'Esta ação não está disponível nesta conta.',
  CHARGE_PROVIDER_UNSUPPORTED: 'Esta conta não emite cobranças. Fale com o administrador do escritório.',
};
/** Recusas por campo que citam o serviço de cobrança. */
const BY_FIELD: Record<string, string> = {
  billingType: 'Forma de pagamento não disponível nesta conta.',
  installmentCount: 'Esta forma de pagamento não aceita parcelas nesta conta.',
  fine: 'Nesta conta, a multa é somente percentual.',
  discount: 'O carnê não aceita desconto.',
};

const neutralText = (message: string) => (neutralError(new ApiError(422, '', message)) as ApiError).message;

/** O erro sem o nome do serviço de cobrança, na mensagem e nos campos. */
export function chargeError(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  const neutral = neutralError(error) as ApiError;
  const missing = /^carnê/i.test(error.message) ? 'Carnê não encontrado.' : 'Cobrança não encontrada.';
  const message = BY_CODE[error.code] ?? (error.status === 404 ? missing : neutral.message);
  const fieldErrors = error.details?.fieldErrors?.map((field) =>
    neutralText(field.message) === field.message
      ? field
      : { ...field, message: BY_FIELD[field.path] ?? 'Valor não aceito nesta conta.' },
  );
  return new ApiError(error.status, error.code, message, { ...error.details, fieldErrors }, error.requestId);
}

const neutral = <T>(request: Promise<T>): Promise<T> =>
  request.catch((error: unknown) => {
    throw chargeError(error);
  });

/** Cliente das rotas de `/financial/charges`: espera mais e devolve os erros em texto neutro. */
export const charges = {
  get: <T>(path: string, query: Query, signal?: AbortSignal) =>
    neutral(api.get<T>(`/financial/charges${path}`, query, { signal, timeout: TIMEOUT })),
  post: <T = void>(path: string, body: object) =>
    neutral(api.post<T>(`/financial/charges${path}`, body, { timeout: TIMEOUT })),
  put: <T = void>(path: string, body: object) =>
    neutral(api.put<T>(`/financial/charges${path}`, body, { timeout: TIMEOUT })),
  del: (path: string, query: Query) =>
    neutral(api.del(`/financial/charges${path}`, undefined, { query, timeout: TIMEOUT })),
};
