import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { CaptainStatus } from '../api';
import type { PageContext } from '../assistant/pageContext';

/** Itens do escritório que a pessoa cita com @ no chat do Assistente. */
export type MentionType = 'matter' | 'contact' | 'activity' | 'document' | 'publication';

export interface ChatMention {
  type: MentionType;
  id: string;
  label: string;
  sublabel?: string | null;
}

/** Habilidade do / : instruções prontas do Assistente para uma tarefa do dia a dia do escritório. */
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

/** Situação do cartão de confirmação de uma alteração pedida pelo Assistente. */
export type ApprovalState = 'requested' | 'done' | 'failed' | 'denied' | 'skipped' | 'expired';

/** Cartão de confirmação: o que a alteração muda e, depois da decisão, como terminou. Nada é gravado sem o OK. */
export interface ChatApproval {
  state: ApprovalState;
  runId?: string;
  callId?: string;
  /** Alterações pedidas juntas têm o mesmo grupo: a tela as mostra num bloco só, com uma autorização para todas. */
  group?: string;
  /** "Criar prazo", "Editar contato", "Excluir processo". */
  title: string;
  /** O item alterado (título da atividade, nome do contato, título do processo). */
  item?: string | null;
  /** Linhas do que muda; `before` só existe na edição. */
  changes: { label: string; before: string | null; after: string | null }[];
  warning?: string | null;
  /** Exclusão: o botão de confirmar fica em vermelho. */
  danger?: boolean;
  /** Depois de feita: o item e o link para ele (ausente quando ele não existe mais). */
  result?: {
    label: string | null;
    href: string | null;
    /** O que ficou por fazer (parte das cobranças não saiu, o rascunho anterior continuou). */
    notice?: string;
  };
  error?: string | null;
}

export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; label: string; summary: string | null; approval?: ChatApproval }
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
  /** Pessoa ou equipe responsável pedida ao Assistente ("Equipe <nome>" no rótulo); sem ela, o formulário abre com quem pede. */
  responsible?: { id: string; name?: string; label: string; kind: 'USER' | 'TEAM' } | null;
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
  /** Modelo em branco pedido expressamente: pode ter campos a preencher. Respostas antigas não trazem o campo. */
  blankTemplate?: boolean;
}

/** Arquivo gerado pelo Assistente (PDF ou Word, no timbrado do escritório), baixado por `id` (endereço assinado). */
export interface ChatFile {
  id: string;
  name: string;
  mime: string;
  format: 'PDF' | 'DOCX';
  size: number;
  /** Documento do Orvya em que o arquivo foi salvo (só quando a pessoa pediu). */
  documentId: string | null;
}

export interface FileProposal {
  type: 'FILE';
  title: string;
  /** De onde saiu: a peça no timbrado (PIECE) ou um modelo do escritório (TEMPLATE). */
  source: { kind?: 'PIECE' | 'TEMPLATE' | 'CHARGES' | 'SIGNATURES'; letterhead?: string | null; template?: string | null };
  matterId: string | null;
  matterTitle: string | null;
  contactId: string | null;
  contactName: string | null;
  files: ChatFile[];
}

export type ChatProposal = ActivityProposal | DocumentProposal | FileProposal;

export interface ChatMessage {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  parts: ChatPart[];
  mentions: ChatMention[];
  skill: string | null;
  proposals: ChatProposal[];
  /** STREAMING só existe enquanto a resposta chega; nunca é gravado. */
  status: 'OK' | 'FAILED' | 'STOPPED' | 'STREAMING';
  error: string | null;
  createdAt: string | null;
  /** Resposta que o servidor ainda está escrevendo (a pessoa voltou à conversa): a tela a relê até terminar. */
  live?: boolean;
  /** Quando a resposta em curso começou (só com `live`). */
  startedAt?: string | null;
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

/** Intervalo entre as leituras de uma resposta em curso no servidor. */
export const LIVE_POLL_MS = 1_500;

/** `follow`: relê a conversa enquanto o servidor escreve uma resposta que esta tela não está recebendo. */
export function useChat(id: string | undefined, follow = true) {
  return useQuery({
    queryKey: CHAT_KEYS.detail(id ?? ''),
    queryFn: ({ signal }) =>
      api.get<{ chat: ChatSummary; messages: ChatMessage[] }>(`/captain/chats/${id}`, undefined, { signal }),
    enabled: !!id,
    retry: false,
    refetchInterval: (q) => (follow && q.state.data?.messages.some((m) => m.live) ? LIVE_POLL_MS : false),
  });
}

/** Para a resposta em curso na conversa (fechar o chat ou a página não para: ela segue no servidor). */
export function stopChat(id: string) {
  return api.post(`/captain/chats/${id}/stop`);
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
  /** Análise profunda: a resposta vai para a rota Forte. */
  deep?: boolean;
  /** Página aberta na tela ao enviar: o registro dela é o assunto padrão do pedido. */
  page?: PageContext;
}

export interface StreamHandlers {
  onStart?: (e: { chat: ChatSummary | null; message: ChatMessage }) => void;
  onText?: (text: string) => void;
  onTool?: (e: { index: number; name: string; label: string }) => void;
  onToolDone?: (e: { index: number; summary: string }) => void;
  onProposal?: (proposal: ChatProposal) => void;
  /** Cartão de confirmação pedido, ou decidido depois da resposta da pessoa. */
  onApproval?: (e: { index: number; summary: string; approval: ChatApproval }) => void;
  onDone?: (e: { message: ChatMessage; chat: ChatSummary | null }) => void;
  /** Depois do `done` da primeira resposta: a conversa com o título que o Assistente deu a ela. */
  onChat?: (e: { chat: ChatSummary }) => void;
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
    case 'approval':
      h.onApproval?.(p);
      break;
    case 'done':
      h.onDone?.(p);
      break;
    case 'chat':
      h.onChat?.(p);
      break;
    case 'error':
      h.onError?.(p);
      break;
  }
}

/**
 * Envia a mensagem e lê a resposta em eventos (SSE no corpo do POST). Erros antes do stream (Assistente indisponível, teto
 * do mês, conversa de outra pessoa) chegam como ApiError. `signal` só fecha a leitura: quem para a resposta é `stopChat`.
 */
export async function streamChat(
  body: SendBody,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  await readStream('/captain/chat/messages', body, handlers, signal);
}

/**
 * Responde aos cartões de confirmação de uma resposta do Assistente: grava o que a pessoa autorizou e a mesma resposta
 * continua em eventos, como em `streamChat`.
 */
export async function streamDecision(
  messageId: string,
  decisions: { callId: string; approved: boolean }[],
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  await readStream(`/captain/chat/messages/${messageId}/decide`, { decisions }, handlers, signal);
}

async function readStream(path: string, body: unknown, handlers: StreamHandlers, signal?: AbortSignal) {
  const res = await api.response('POST', path, body, {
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
  DEADLINE: { proposed: 'Prazo proposto pelo Assistente', plural: 'prazos' },
  TASK: { proposed: 'Tarefa proposta pelo Assistente', plural: 'tarefas' },
  HEARING: { proposed: 'Audiência proposta pelo Assistente', plural: 'audiências' },
  EVENT: { proposed: 'Evento proposto pelo Assistente', plural: 'eventos' },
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
