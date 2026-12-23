import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Chat, ChatConfig, Conversation, Mention, MentionType } from './types';

export const KEYS = {
  config: ['captain', 'chat', 'config'],
  chats: ['captain', 'chats'],
  chat: (id: string | null) => ['captain', 'chat', id],
} as const;

/** Habilidades e tipos de registro liberados para a pessoa. */
export const useChatConfig = (enabled: boolean) =>
  useQuery({
    queryKey: KEYS.config,
    queryFn: ({ signal }) => api.get<ChatConfig>('/captain/chat/config', undefined, { signal }),
    staleTime: 60_000,
    retry: false,
    enabled,
  });

/** Conversas da pessoa, da mais recente à mais antiga. A pesquisa olha o nome e o texto das mensagens. */
export const useChats = (q: string) =>
  useQuery({
    queryKey: [...KEYS.chats, q],
    queryFn: ({ signal }) => api.get<Chat[]>('/captain/chats', { q }, { signal }),
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });

/** A API devolve no máximo estas conversas, sem dizer que há mais. */
export const CHATS_LIMIT = 200;

export const searchMentions = (q: string, type: MentionType | null, signal: AbortSignal) =>
  api.get<Mention[]>('/captain/chat/mentions', { q: q.slice(0, 100), type }, { signal });

export const updateChat = (id: string, change: { title?: string; pinned?: boolean }) =>
  api.patch<Chat>(`/captain/chats/${id}`, change);

/** O que uma conversa aberta pede ao servidor. */
export const conversationServer = {
  /** Resposta em eventos. Não tem limite de tempo: o Assistente pode ficar um minuto lendo antes de escrever. */
  stream: (path: string, body: unknown, signal: AbortSignal) =>
    api.response('POST', path, body, { signal, timeout: 0, headers: { Accept: 'text/event-stream' } }),
  load: (id: string, signal?: AbortSignal) =>
    api.get<Conversation>(`/captain/chats/${id}`, undefined, { signal }),
  list: () => api.get<Chat[]>('/captain/chats'),
  stop: (id: string) => api.post(`/captain/chats/${id}/stop`),
};

export type ConversationServer = typeof conversationServer;
