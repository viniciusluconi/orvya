import { api, ApiError } from '@/lib/api';
import type { ChatMessage, ChatPoll, ChatStarted, ChatStatus } from './chat';

/** Chamadas do chat de suporte dentro do app, pela sessão do app (cookie, CSRF e a identidade da aba). */
export const chatApi = {
  status: () => api.get<Partial<ChatStatus>>('/support/chat/status'),
  /** Começa (ou reabre) o atendimento da pessoa logada. Erros de campo: `phone` e `message`. */
  start: (body: { phone: string; message: string; page: string }) => api.post<ChatStarted>('/support/chat', body),
  messages: (after: number) => api.get<ChatPoll>('/support/chat/messages', { after }),
  send: (text: string) => api.post<{ message: ChatMessage }>('/support/chat/messages', { text }),
};

/** Chat no app desligado no Super Admin (503). */
export const isChatDisabled = (e: unknown) => e instanceof ApiError && e.code === 'CHAT_DISABLED';

/** A pessoa não tem atendimento (404): volta para a conversa guiada. */
export const isChatNotFound = (e: unknown) => e instanceof ApiError && e.status === 404 && e.code === 'CHAT_NOT_FOUND';

/** Pedido descartado pela troca de sessão ou de escritório na aba (o cliente da API recusa a resposta antiga). */
export const isAborted = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
