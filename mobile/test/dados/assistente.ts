import { onlineManager } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { AssistantScreen } from '@/features/assistente/AssistantScreen';
import { ConversationsScreen } from '@/features/assistente/ConversationsScreen';
import type { StreamEvent } from '@/features/assistente/stream';
import type {
  ActivityProposal,
  Approval,
  Chat,
  ChatConfig,
  Conversation,
  DraftProposal,
  FileProposal,
  Message,
  Skill,
  StatusResponse,
  ToolPart,
} from '@/features/assistente/types';
import { server, Stream } from '../servidor';
import { act, fireEvent, openScreen, screen } from '../telas';

// Conversas fictícias com o Assistente. As respostas são gravadas aqui: nenhum teste chama um modelo.

const FEATURES = {
  editor: true,
  publications: true,
  matters: true,
  copilot: true,
  knowledge: true,
  research: true,
  triage: true,
};

export const status = (changes: Partial<StatusResponse> = {}): StatusResponse => ({
  available: true,
  ready: true,
  canUse: true,
  features: FEATURES,
  credits: { total: 500, used: 20, left: 480, low: false, blocked: false },
  reason: null,
  ...changes,
});

export const NO_CREDITS = status({
  canUse: false,
  credits: { total: 500, used: 500, left: 0, low: true, blocked: true },
  reason: 'Os créditos do Assistente deste mês acabaram. Eles voltam no dia 1º do próximo mês.',
});

const skill = (changes: Partial<Skill> & Pick<Skill, 'id' | 'label'>): Skill => ({
  group: 'Processos e agenda',
  description: `Instrução pronta: ${changes.label}.`,
  mention: null,
  placeholder: 'Escreva o que precisa',
  ...changes,
});

export const SKILLS: Skill[] = [
  skill({
    id: 'resumo',
    label: 'Resumir processo',
    mention: 'matter',
    placeholder: 'Cite o processo com @ e, se quiser, o foco do resumo',
  }),
  skill({ id: 'agenda', label: 'Minha semana' }),
  skill({ id: 'publicacoes', label: 'Triagem de publicações', mention: 'publication' }),
  skill({ id: 'cliente', label: 'Panorama do cliente', mention: 'contact' }),
  skill({ id: 'minuta', label: 'Redigir minuta', group: 'Redação', mention: 'matter' }),
  skill({
    id: 'assinatura',
    label: 'Enviar para assinatura',
    group: 'Redação',
    mention: 'contact',
    description: 'Envelope no ODSign com um documento do Orvya, um anexo ou a peça gerada aqui.',
  }),
  skill({ id: 'prazo', label: 'Calcular prazo', group: 'Cálculos e organização' }),
];

export const CONFIG: ChatConfig = {
  status: status(),
  skills: SKILLS,
  mentionTypes: ['matter', 'contact', 'activity', 'document', 'publication'],
};

export const chat = (changes: Partial<Chat> = {}): Chat => ({
  id: 'c1',
  title: 'Prazos da semana',
  pinned: false,
  lastMessageAt: '2026-12-22T17:32:00+00:00',
  createdAt: '2026-12-22T17:30:00+00:00',
  ...changes,
});

const message = (changes: Partial<Message> & Pick<Message, 'id' | 'role'>): Message => ({
  content: '',
  parts: [],
  mentions: [],
  skill: null,
  proposals: [],
  status: 'OK',
  error: null,
  createdAt: '2026-12-22T17:31:00+00:00',
  ...changes,
});

export const question = (content: string, changes: Partial<Message> = {}): Message =>
  message({ id: 'p1', role: 'USER', content, createdAt: '2026-12-22T17:30:00+00:00', ...changes });

/** Resposta gravada. Sem `parts`, o texto é a única parte. */
export const answer = (content: string, changes: Partial<Message> = {}): Message =>
  message({
    id: 'r1',
    role: 'ASSISTANT',
    content,
    parts: content ? [{ type: 'text', text: content }] : [],
    ...changes,
  });

export const conversation = (messages: Message[], changes: Partial<Chat> = {}): Conversation => ({
  chat: chat(changes),
  messages,
});

export const tool = (name: string, label: string, summary: string | null, approval?: Approval): ToolPart => ({
  type: 'tool',
  name,
  label,
  summary,
  ...(approval && { approval }),
});

/** Cartão à espera da pessoa. `callId` só vem com a resposta gravada. */
export const approval = (changes: Partial<Approval> = {}): Approval => ({
  state: 'requested',
  callId: 'chamada-1',
  runId: 'execucao-1',
  title: 'Criar tarefa',
  item: 'Ligar para o cliente',
  changes: [
    { label: 'Data', before: null, after: '24/12/2026' },
    { label: 'Responsável', before: null, after: 'Rafael Costa' },
  ],
  ...changes,
});

export const DEADLINE: ActivityProposal = {
  type: 'DEADLINE',
  title: 'Contestação',
  titleItemId: 'titulo-contestacao',
  date: '2027-01-11',
  time: null,
  matterId: 'm1',
  matterTitle: 'Marina Prates x Construtora Horizonte',
  description: 'Prazo de 15 dias úteis.',
  responsible: { id: 'u-rafael', name: 'Rafael Costa', label: 'Rafael Costa', kind: 'USER' },
};

const NO_LINKS = { matterId: null, matterTitle: null, contactId: null, contactName: null };

export const NOTICE: FileProposal = {
  type: 'FILE',
  title: 'Notificação extrajudicial',
  source: { kind: 'PIECE' },
  ...NO_LINKS,
  matterId: 'm1',
  matterTitle: 'Marina Prates x Construtora Horizonte',
  files: [
    {
      id: 'arquivo.pdf-assinado',
      name: 'notificacao.pdf',
      mime: 'application/pdf',
      format: 'PDF',
      size: 48_000,
      documentId: null,
    },
    {
      id: 'arquivo.word-assinado',
      name: 'notificacao.docx',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      format: 'DOCX',
      size: 21_000,
      documentId: null,
    },
  ],
};

export const OLD_DRAFT: DraftProposal = {
  type: 'DOCUMENT',
  title: 'Minuta de acordo',
  content: '# Acordo\n\nAs partes ajustam o valor de **R$ 5.000,00**.\n\n1. Pagamento à vista.',
  ...NO_LINKS,
};

/** Os bytes de um evento, como o servidor os escreve. */
export const frame = (event: StreamEvent) => {
  const { type, ...data } = event;
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
};

/** Resposta que o teste conduz: `push` manda um evento, `end` fecha a ligação e `fail` a derruba. */
export class LiveAnswer {
  private readonly encoder = new TextEncoder();
  private readonly queue: (Uint8Array | Error | null)[] = [];
  private wake: (() => void) | null = null;

  private add(item: Uint8Array | Error | null) {
    this.queue.push(item);
    this.wake?.();
  }

  push(...events: StreamEvent[]) {
    this.add(this.encoder.encode(events.map(frame).join('')));
  }

  /** Bytes crus, para cortar no meio de uma letra ou de um bloco. */
  bytes(chunk: Uint8Array) {
    this.add(chunk);
  }

  end() {
    this.add(null);
  }

  fail(error: Error = new TypeError('Network request failed')) {
    this.add(error);
  }

  async *chunks(): AsyncGenerator<Uint8Array> {
    for (;;) {
      if (!this.queue.length) await new Promise<void>((resolve) => (this.wake = resolve));
      const item = this.queue.shift();
      if (item === null) return;
      if (item instanceof Error) throw item;
      if (item) yield item;
    }
  }

  get stream() {
    return new Stream(this.chunks());
  }
}

/** Resposta inteira de uma vez. */
export const recorded = (...events: StreamEvent[]) => {
  const live = new LiveAnswer();
  live.push(...events);
  live.end();
  return live.stream;
};

export const SEND = 'POST /captain/chat/messages';

/** Abre as telas do Assistente, com ele ligado e uma conversa na lista. */
export const openAssistant = (
  url = '/assistente/nova',
  answers: Record<string, unknown> = {},
  options: Parameters<typeof openScreen>[3] = {},
) =>
  openScreen(
    url,
    {
      _layout: Stack,
      'assistente/nova': AssistantScreen,
      'assistente/[id]': AssistantScreen,
      'assistente/conversas': ConversationsScreen,
    },
    {
      'GET /captain/status': status(),
      'GET /captain/chat/config': CONFIG,
      'GET /captain/chats': [chat()],
      ...answers,
    },
    {
      others: ['processos/[id]', 'atividades/[id]', 'atividades/nova', 'documentos/[id]/editar', 'perfil'],
      ...options,
    },
  );

/** Abre uma conversa guardada com estas mensagens. */
export const openSaved = (
  messages: Message[],
  answers: Record<string, unknown> = {},
  options: Parameters<typeof openScreen>[3] = {},
) =>
  openAssistant('/assistente/c1', { 'GET /captain/chats/c1': conversation(messages), ...answers }, options);

export const ASKED = question('Quais prazos vencem?');

/** Corpo do último pedido a um endereço. */
export const lastBody = (route = SEND) => server.sent(route).at(-1)!.body;

export const messageBox = () => screen.getByLabelText('Mensagem para o Assistente');

/** Escreve na caixa como no iPhone: o texto e, depois dele, o cursor. */
export async function type(text: string) {
  await fireEvent(messageBox(), 'focus');
  await fireEvent.changeText(messageBox(), text);
  await fireEvent(messageBox(), 'selectionChange', {
    nativeEvent: { selection: { start: text.length, end: text.length } },
  });
}

export const press = async (label: string) => fireEvent.press(await screen.findByLabelText(label));

/** Tira e devolve a internet do aparelho. */
export const connected = (online: boolean) => act(async () => onlineManager.setOnline(online));
