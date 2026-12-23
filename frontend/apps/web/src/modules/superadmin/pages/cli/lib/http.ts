import { api, ApiError } from '@/lib/api';

export { ApiError as HttpError };

/** O que dizer quando o pedido não teve resposta. */
export const OFFLINE = 'Sem conexão. Confira a internet e tente de novo.';

/** A sessão do Orvya acabou, ou esta pessoa não usa mais a CLI: só entrando de novo no app. */
export const sessionOver = (e: unknown): boolean =>
  e instanceof ApiError && ([401, 403, 419].includes(e.status) || e.code === 'SESSION_CONTEXT_CHANGED');

/** O bilhete de uma conexão com o serviço da CLI: vale uma vez, por segundos. */
export const ticket = async (): Promise<string> =>
  (await api.post<{ ticket: string }>('/superadmin/cli/ticket')).ticket;
