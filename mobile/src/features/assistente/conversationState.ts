import type { PickedFile } from '@/lib/file-rules';
import type { Chat, Conversation, Mention, Message, Skill } from './types';

/** O que a pessoa escreveu na caixa. */
export interface Question {
  content: string;
  mentions: Mention[];
  skill: Skill | null;
  /** Análise profunda: vale só para esta pergunta. */
  deep: boolean;
  files: PickedFile[];
}

export interface ConversationState {
  /** Vazio até a conversa nova começar no servidor. */
  id: string | null;
  chat: Chat | null;
  messages: Message[];
  /**
   * `receiving`: a resposta chega nesta tela; `lost`: a ligação caiu, e a conversa é relida até a resposta terminar no
   * servidor. Em `idle` ainda pode haver uma resposta em curso só no servidor: veja `isAnswering`.
   */
  link: 'idle' | 'receiving' | 'lost';
  /** O que o Assistente faz depois de a pessoa responder aos cartões. */
  resuming: string | null;
}

export const isAnswering = ({ link, messages }: Pick<ConversationState, 'link' | 'messages'>) =>
  link !== 'idle' || messages.some((message) => message.status === 'STREAMING');

export interface ConversationEvents {
  /** A pergunta não começou a ser respondida e volta para a caixa; sem pergunta, só o motivo. */
  refused: (error: unknown, question?: Question) => void;
  /** A lista de conversas e o saldo de créditos mudaram. */
  changed: () => void;
  /** A conversa da tela é a que está gravada. */
  saved: (conversation: Conversation) => void;
  /** A conversa precisa ser relida do servidor. */
  reload: (id: string) => void;
  /** Uma alteração autorizada foi gravada; `tool` diz de que tipo de registro. */
  wrote: (tool: string) => void;
}

const LOCAL = 'local-';
let localIds = 0;

/** Mensagem que ainda não foi gravada no servidor. */
export const localMessage = (message: Partial<Message> & Pick<Message, 'role' | 'status'>): Message => ({
  id: `${LOCAL}${++localIds}`,
  content: '',
  parts: [],
  mentions: [],
  skill: null,
  proposals: [],
  error: null,
  createdAt: new Date().toISOString(),
  ...message,
});

/** Criada nesta tela, à espera da que o servidor grava. */
export const isLocalMessage = ({ id }: Message) => id.startsWith(LOCAL);

export const questionsIn = (messages: Message[]) =>
  messages.filter((message) => message.role === 'USER').length;

/** Anexo que ainda tem o arquivo no aparelho. */
export const hasFile = (part: Message['parts'][number]) => part.type === 'attachment' && !!part.uri;

/** Acrescenta um trecho de texto à resposta. */
export function withText(parts: Message['parts'], text: string): Message['parts'] {
  const last = parts.at(-1);
  if (last?.type === 'text') return [...parts.slice(0, -1), { ...last, text: last.text + text }];
  // O servidor já tira as quebras do começo de um trecho novo; aqui é só garantia.
  return [...parts, { type: 'text', text: text.replace(/^\n+/, '') }];
}
