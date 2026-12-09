import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { CaptainStatus } from '../api';

/** Itens do escritório que a pessoa cita com @ no chat do Captain. */
export type MentionType = 'matter' | 'contact' | 'activity' | 'document' | 'publication';

export interface ChatMention {
  type: MentionType;
  id: string;
  label: string;
  sublabel?: string | null;
}

/** Habilidade do / : instruções prontas do Captain para uma tarefa do dia a dia do escritório. */
export interface ChatSkill {
  id: string;
  label: string;
  group: string;
  description: string;
  /** Tipo de item que a habilidade pede (o seletor de @ abre filtrado nele). */
  mention: MentionType | null;
  placeholder: string;
}

export interface ChatConfig {
  status: CaptainStatus;
  skills: ChatSkill[];
  mentionTypes: MentionType[];
}

export interface ChatSummary {
  id: string;
  title: string;
  pinned: boolean;
  lastMessageAt: string | null;
  createdAt: string | null;
}

export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; label: string; summary: string | null }
  /** Arquivo anexado pela pessoa (só nas mensagens dela). `preview` só existe na tela, antes de o servidor responder. */
  | { type: 'attachment'; name: string; mime: string; size: number; preview?: string | null };

export type ActivityKind = 'DEADLINE' | 'TASK' | 'HEARING' | 'EVENT';

export interface ActivityProposal {
  type: ActivityKind;
  title: string;
  /** Item da tabela de títulos do escritório; ausente quando o tipo não tem títulos cadastrados (e nas propostas antigas). */
  titleItemId?: string;
  date: string;
  time: string | null;
  matterId: string | null;
  matterTitle: string | null;
  description: string | null;
}

export interface DocumentProposal {
  type: 'DOCUMENT';
  title: string;
  /** Texto em Markdown. */
  content: string;
  matterId: string | null;
  matterTitle: string | null;
  contactId: string | null;
  contactName: string | null;
}

export type ChatProposal = ActivityProposal | DocumentProposal;

export interface ChatMessage {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  parts: ChatPart[];
  mentions: ChatMention[];
  skill: string | null;
  proposals: ChatProposal[];
  /** STREAMING só existe na tela, enquanto a resposta chega. */
  status: 'OK' | 'FAILED' | 'STOPPED' | 'STREAMING';
  error: string | null;
  createdAt: string | null;
}

export const CHAT_KEYS = {
  config: ['captain', 'chat', 'config'] as const,
  list: (q = '') => ['captain', 'chats', q] as const,
  lists: ['captain', 'chats'] as const,
  detail: (id: string) => ['captain', 'chat', id] as const,
};

export function useChatConfig() {
  return useQuery({
    queryKey: CHAT_KEYS.config,
    queryFn: ({ signal }) => api.get<ChatConfig>('/captain/chat/config', undefined, { signal }),
    staleTime: 60_000,
    retry: false,
  });
}

export function useChats(q: string) {
  return useQuery({
    queryKey: CHAT_KEYS.list(q),
    queryFn: ({ signal }) => api.get<ChatSummary[]>('/captain/chats', q ? { q } : undefined, { signal }),
    staleTime: 15_000,
    placeholderData: (previous) => previous,
  });
}

export function useChat(id: string | undefined) {
  return useQuery({
    queryKey: CHAT_KEYS.detail(id ?? ''),
    queryFn: ({ signal }) =>
      api.get<{ chat: ChatSummary; messages: ChatMessage[] }>(`/captain/chats/${id}`, undefined, { signal }),
    enabled: !!id,
    retry: false,
  });
}

export function searchMentions(q: string, type: MentionType | null, signal?: AbortSignal) {
  return api.get<ChatMention[]>(
    '/captain/chat/mentions',
    { ...(q ? { q } : {}), ...(type ? { type } : {}) },
    { signal },
  );
}

export interface SendBody {
  chatId?: string | null;
  content?: string;
  mentions?: { type: MentionType; id: string }[];
  skill?: string | null;
  attachments?: { name: string; type: string; data: string }[];
  regenerate?: boolean;
}

export interface StreamHandlers {
  onStart?: (e: { chat: ChatSummary | null; message: ChatMessage }) => void;
  onText?: (text: string) => void;
  onTool?: (e: { index: number; name: string; label: string }) => void;
  onToolDone?: (e: { index: number; summary: string }) => void;
  onProposal?: (proposal: ChatProposal) => void;
  onDone?: (e: { message: ChatMessage; chat: ChatSummary | null }) => void;
  onError?: (e: { message: string; code?: string | null; assistant?: ChatMessage }) => void;
}

/** Um bloco SSE (`event:` e `data:`) para o tratador do evento. Blocos desconhecidos são ignorados. */
export function dispatchFrame(frame: string, h: StreamHandlers) {
  let event = 'message';
  const data: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (!data.length) return;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(data.join('\n'));
  } catch {
    return;
  }
  const p = payload as never;
  switch (event) {
    case 'start':
      h.onStart?.(p);
      break;
    case 'text':
      h.onText?.(String((payload as { text?: unknown }).text ?? ''));
      break;
    case 'tool':
      h.onTool?.(p);
      break;
    case 'tool_done':
      h.onToolDone?.(p);
      break;
    case 'proposal':
      h.onProposal?.((payload as { proposal: ChatProposal }).proposal);
      break;
    case 'done':
      h.onDone?.(p);
      break;
    case 'error':
      h.onError?.(p);
      break;
  }
}

/**
 * Envia a mensagem e lê a resposta em eventos (SSE no corpo do POST). Erros antes do stream (Captain indisponível, teto
 * do mês, conversa de outra pessoa) chegam como ApiError; `signal` interrompe a resposta (o servidor guarda até ali).
 */
export async function streamChat(
  body: SendBody,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const res = await api.response('POST', '/captain/chat/messages', body, {
    signal,
    headers: { Accept: 'text/event-stream' },
  });
  if (!res.body) {
    // Sem corpo legível (navegador antigo): o texto inteiro de uma vez.
    for (const frame of (await res.text()).split('\n\n')) dispatchFrame(frame, handlers);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let cut = buffer.indexOf('\n\n');
    while (cut >= 0) {
      dispatchFrame(buffer.slice(0, cut), handlers);
      buffer = buffer.slice(cut + 2);
      cut = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) dispatchFrame(buffer, handlers);
}

export const MENTION_META: Record<MentionType, { label: string; plural: string }> = {
  matter: { label: 'Processo', plural: 'Processos' },
  contact: { label: 'Contato', plural: 'Contatos' },
  activity: { label: 'Atividade', plural: 'Atividades' },
  document: { label: 'Documento', plural: 'Documentos' },
  publication: { label: 'Publicação', plural: 'Publicações' },
};

/** Textos de cada tipo de atividade proposta, com a concordância de cada um ("tarefa proposta", "prazo proposto"). */
export const ACTIVITY_COPY: Record<ActivityKind, { proposed: string; plural: string }> = {
  DEADLINE: { proposed: 'Prazo proposto pelo Captain', plural: 'prazos' },
  TASK: { proposed: 'Tarefa proposta pelo Captain', plural: 'tarefas' },
  HEARING: { proposed: 'Audiência proposta pelo Captain', plural: 'audiências' },
  EVENT: { proposed: 'Evento proposto pelo Captain', plural: 'eventos' },
};

/** Página do item citado (a atividade abre por cima da página atual, como no resto do app). */
export function mentionHref(m: { type: MentionType; id: string }): string {
  switch (m.type) {
    case 'matter':
      return `/app/matters/${m.id}`;
    case 'contact':
      return `/app/contacts/${m.id}`;
    case 'document':
      return `/app/documents/${m.id}/edit`;
    case 'publication':
      return `/app/publications/${m.id}`;
    case 'activity':
      return `?activity=${m.id}`;
  }
}
