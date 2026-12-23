import { ApiError } from '@/lib/errors';
import { AnswerStream } from './answerStream';
import type { ConversationServer } from './api';
import {
  hasFile,
  isAnswering,
  isLocalMessage,
  localMessage,
  questionsIn,
  withText,
  type ConversationEvents,
  type ConversationState,
  type Question,
} from './conversationState';
import { streamError } from './errors';
import { skipApprovals } from './message';
import type { StreamEvent } from './stream';
import type { Chat, Conversation, Decision, Message, SendBody, ToolPart } from './types';

/** Um pedido em curso nesta tela. */
interface Run {
  stream: AnswerStream;
  answerId: string;
  /** Mensagens de antes do pedido: a tela volta a elas quando o servidor não o aceita. */
  before: Message[];
  /** Só quando há uma pergunta nova: refazer e responder aos cartões não têm. `at` é a hora do envio, no aparelho. */
  asked?: { question: Question; id: string; at: number };
  /** Posição das partes da resposta no servidor → na tela. */
  parts: Map<number, number>;
  stopWanted?: boolean;
}

/** Sem começo depois disto, o pedido de parar só fecha a ligação. */
const STOP_WAIT_MS = 3000;
/** Tempo para o servidor guardar uma resposta interrompida. */
const SETTLE_MS = 1200;
/** Depois disto sem sinal da resposta, ela é dada como perdida. */
const GIVE_UP_MS = 20_000;
/** Diferença aceita entre o relógio do aparelho e o do servidor. */
const CLOCK_SKEW_MS = 5 * 60_000;

const isSameQuestion = (one: Question, other: Question | undefined) =>
  JSON.stringify(one) === JSON.stringify(other);

/**
 * Uma conversa aberta. Manda as perguntas, monta a resposta com o que chega e, quando a ligação cai ou a pessoa sai e
 * volta, acompanha a resposta que segue no servidor. Não conhece telas nem consultas: avisa por `events`, e a tela lê
 * `getState`.
 */
export class LiveConversation {
  private state: ConversationState;
  private run: Run | null = null;
  private events: ConversationEvents | null = null;
  private readonly listeners = new Set<() => void>();
  /** A mensagem troca de id quando o servidor a grava; na tela ela continua sendo a mesma. */
  private readonly keys = new Map<string, string>();
  private readonly written = new Set<string>();
  private lostAt = 0;
  /** Pergunta que voltou para a caixa sem dar para saber se o servidor a recebeu. */
  private unsure: Run | null = null;

  constructor(
    id: string | null,
    private readonly server: ConversationServer,
  ) {
    this.state = { id, chat: null, messages: [], link: 'idle', resuming: null };
  }

  getState = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Identidade da mensagem na tela, a mesma antes e depois de ela ser gravada. */
  keyOf = (message: Message) => this.keys.get(message.id) ?? message.id;

  /** Liga a tela. A função devolvida a desliga: a resposta em curso segue no servidor. */
  connect(events: ConversationEvents) {
    this.events = events;
    return () => {
      const { run } = this;
      this.run = null;
      // Antes de começar, a ligação precisa ficar aberta: fechá-la agora poderia perder a pergunta.
      if (run?.stream.started) run.stream.close();
    };
  }

  private set(patch: Partial<ConversationState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private patch(id: string, change: (message: Message) => Message, rest: Partial<ConversationState> = {}) {
    this.set({
      ...rest,
      messages: this.state.messages.map((message) => (message.id === id ? change(message) : message)),
    });
  }

  // ---------- pedidos da pessoa ----------

  /** Manda uma pergunta. `build` monta o corpo (e lê os anexos) já com a mensagem na tela. */
  send(question: Question, build: () => Promise<Omit<SendBody, 'chatId'>>) {
    if (isAnswering(this.state)) return;
    const { id, messages: before } = this.state;
    const asked = localMessage({
      role: 'USER',
      status: 'OK',
      content: question.content,
      mentions: question.mentions,
      skill: question.skill?.id ?? null,
      parts: question.files.map(({ name, mime, size, uri }) => ({
        type: 'attachment',
        name,
        mime,
        size,
        uri,
      })),
    });
    const answer = localMessage({ role: 'ASSISTANT', status: 'STREAMING' });
    this.set({ messages: [...before.map(skipApprovals), asked, answer], link: 'receiving', resuming: null });
    void this.start(
      { answerId: answer.id, before, asked: { question, id: asked.id, at: Date.now() } },
      '/captain/chat/messages',
      async () => ({ ...(await build()), chatId: id }),
    );
  }

  /** Refaz a última resposta. O servidor reaproveita a pergunta, com os registros e os anexos dela. */
  regenerate(options: Pick<SendBody, 'deep' | 'page'>) {
    const { id, messages: before } = this.state;
    if (!id || isAnswering(this.state)) return;
    const answer = localMessage({ role: 'ASSISTANT', status: 'STREAMING' });
    const kept = before.at(-1)?.role === 'ASSISTANT' ? before.slice(0, -1) : before;
    this.set({ messages: [...kept, answer], link: 'receiving', resuming: null });
    void this.start({ answerId: answer.id, before }, '/captain/chat/messages', async () => ({
      chatId: id,
      regenerate: true,
      ...options,
    }));
  }

  /** Responde a todos os cartões de uma resposta de uma vez. A mesma resposta continua. */
  decide(answerId: string, decisions: Decision[]) {
    const { messages: before } = this.state;
    const answer = before.find((message) => message.id === answerId);
    if (!answer || !decisions.length || isAnswering(this.state)) return;
    this.patch(answerId, (message) => ({ ...message, status: 'STREAMING' }), {
      link: 'receiving',
      resuming: decisions.some((decision) => decision.approved)
        ? 'Gravando o que você autorizou'
        : 'Retomando a resposta',
    });
    void this.start(
      { answerId, before, parts: new Map(answer.parts.map((_, index) => [index, index])) },
      `/captain/chat/messages/${answerId}/decide`,
      async () => ({ decisions }),
    );
  }

  stop() {
    const { run } = this;
    if (run && !run.stream.started) {
      run.stopWanted = true;
      setTimeout(() => {
        if (this.run === run && !run.stream.started) run.stream.close();
      }, STOP_WAIT_MS);
    } else if (isAnswering(this.state)) this.halt();
  }

  /** Para no servidor, que guarda a resposta até onde chegou, e deixa de recebê-la aqui. */
  private halt() {
    const { run } = this;
    const { id } = this.state;
    run?.stream.flush();
    this.run = null;
    this.set({
      link: 'idle',
      messages: this.state.messages.map((message) =>
        message.status === 'STREAMING' ? { ...message, status: 'STOPPED' } : message,
      ),
    });
    run?.stream.close();
    if (!id) return;
    this.server
      .stop(id)
      .catch((error) => {
        if (!run) this.events?.refused(error);
      })
      .finally(() => setTimeout(() => this.events?.reload(id), run ? SETTLE_MS : 0));
  }

  /** O app voltou para a frente: o iPhone pode ter derrubado a ligação sem avisar. */
  wake() {
    if (this.run) this.drop(this.run);
  }

  // ---------- conversa gravada ----------

  /** A conversa como está no servidor. No meio de uma resposta que chega aqui, a tela já está à frente dela. */
  receive({ chat, messages }: Conversation) {
    const { id, link, messages: shown } = this.state;
    if (this.run || chat.id !== id) return;
    const tail = shown.at(-1);
    const last = messages.at(-1);
    const isLocal = tail?.role === 'ASSISTANT' && isLocalMessage(tail);
    // Interrompida e ainda não gravada: fica no fim até a próxima leitura.
    const unsaved = isLocal && last?.role === 'USER' ? tail : null;
    if (unsaved && link === 'lost' && Date.now() - this.lostAt < GIVE_UP_MS) return;
    if (isLocal && last?.role === 'ASSISTANT') this.keys.set(last.id, this.keyOf(tail));
    const files = new Map(shown.map((message) => [message.id, message.parts.filter(hasFile)]));
    this.set({
      chat,
      link: 'idle',
      messages: [
        ...messages.map((message) =>
          files.get(message.id)?.length
            ? { ...message, parts: files.get(message.id) as Message['parts'] }
            : message,
        ),
        ...(unsaved
          ? [unsaved.status === 'STREAMING' ? { ...unsaved, status: 'FAILED' as const } : unsaved]
          : []),
      ],
    });
    this.noteWrites(messages, shown.length > 0);
  }

  /** Avisa das alterações que terminaram de ser gravadas. As de antes de a tela abrir não contam. */
  private noteWrites(messages: Message[], announce: boolean) {
    for (const part of messages.flatMap((message) => message.parts)) {
      const call = part.type === 'tool' && part.approval?.state === 'done' ? part.approval.callId : null;
      if (part.type !== 'tool' || !call || this.written.has(call)) continue;
      this.written.add(call);
      if (announce) this.events?.wrote(part.name);
    }
  }

  // ---------- resposta que chega ----------

  private async start(
    options: Omit<Run, 'stream' | 'parts'> & Partial<Run>,
    path: string,
    build: () => Promise<unknown>,
  ) {
    const run: Run = {
      parts: new Map(),
      ...options,
      stream: new AnswerStream(
        (event) => this.take(run, event),
        () => this.drop(run),
      ),
    };
    this.run = run;
    const { unsure } = this;
    this.unsure = null;
    try {
      if (unsure?.asked && isSameQuestion(unsure.asked.question, run.asked?.question)) {
        const found = await this.find(unsure, unsure.asked);
        if (found) {
          if (this.run === run) this.adopt(run, found);
          return;
        }
      }
      await run.stream.read(async (signal) => this.server.stream(path, await build(), signal));
      // O corpo acabou sem o fim da resposta (tempo máximo do servidor): ela é relida.
      if (!run.stream.finished) await this.broken(run);
    } catch (error) {
      await this.broken(run, error);
    }
  }

  private take(run: Run, event: StreamEvent) {
    if (event.type === 'chat' && this.state.id === event.chat.id) {
      this.set({ chat: event.chat });
      // Com outra pergunta já em curso, o título novo é guardado no fim dela.
      if (!isAnswering(this.state)) this.events?.saved({ chat: event.chat, messages: this.state.messages });
    }
    if (event.type === 'chat' || event.type === 'start') this.events?.changed();
    if (this.run !== run) {
      // A pessoa saiu antes do começo: agora que o servidor tem o pedido, a ligação pode fechar.
      if (run.stream.started && !run.stream.finished) run.stream.close();
      return;
    }
    this.apply(run, event);
    if (run.stopWanted && run.stream.started && this.run === run) this.halt();
  }

  private apply(run: Run, event: StreamEvent) {
    const { answerId, asked } = run;
    switch (event.type) {
      case 'start': {
        const { chat, message } = event;
        if (!asked) return;
        this.keys.set(message.id, asked.id);
        this.patch(
          asked.id,
          (local) => ({ ...message, parts: local.parts.length ? local.parts : message.parts }),
          { id: chat?.id ?? this.state.id, chat: chat ?? this.state.chat },
        );
        return;
      }
      case 'text':
        this.patch(answerId, (answer) => ({ ...answer, parts: withText(answer.parts, event.text) }));
        return;
      case 'tool': {
        const { index, name, label } = event;
        this.patch(answerId, (answer) => {
          run.parts.set(index, answer.parts.length);
          return { ...answer, parts: [...answer.parts, { type: 'tool', name, label, summary: null }] };
        });
        return;
      }
      case 'tool_done':
        this.patchTool(run, event.index, { summary: event.summary });
        return;
      case 'approval':
        this.patchTool(run, event.index, { summary: event.summary, approval: event.approval });
        this.noteWrites(this.state.messages, true);
        return;
      case 'proposal':
        this.patch(answerId, (answer) => ({ ...answer, proposals: [...answer.proposals, event.proposal] }));
        return;
      case 'done':
        this.finish(run, () => event.message, event.chat);
        return;
      case 'error':
        this.finish(run, (answer) => ({
          ...(event.assistant ?? answer),
          status: 'FAILED',
          failure: streamError(event.code),
        }));
    }
  }

  private patchTool(run: Run, index: number, change: Partial<ToolPart>) {
    const at = run.parts.get(index);
    this.patch(run.answerId, (answer) => ({
      ...answer,
      parts: answer.parts.map((part, n) =>
        n === at && part.type === 'tool' ? { ...part, ...change } : part,
      ),
    }));
  }

  /** A caixa destrava já: a ligação só continua aberta à espera do título da conversa. */
  private finish(run: Run, change: (answer: Message) => Message, chat?: Chat | null) {
    this.run = null;
    this.patch(
      run.answerId,
      (answer) => {
        const message = change(answer);
        this.keys.set(message.id, this.keyOf(answer));
        return message;
      },
      { link: 'idle', chat: chat ?? this.state.chat },
    );
    const { chat: current, messages } = this.state;
    this.noteWrites(messages, true);
    if (current) this.events?.saved({ chat: current, messages });
    this.events?.changed();
  }

  // ---------- quando a ligação falha ----------

  /** Fecha a ligação por conta própria. A resposta que já começou passa a ser acompanhada no servidor. */
  private drop(run: Run) {
    if (this.run === run && run.stream.started) this.lose(run);
    run.stream.close();
  }

  /** A resposta continua no servidor: a tela mantém o que chegou e passa a reler a conversa. */
  private lose(run: Run) {
    run.stream.flush();
    this.run = null;
    this.lostAt = Date.now();
    this.set({ link: 'lost' });
    if (this.state.id) this.events?.reload(this.state.id);
  }

  private async broken(run: Run, error?: unknown) {
    const { asked, stream } = run;
    if (this.run !== run) {
      // Fora desta conversa e recusada antes de começar: ninguém mais avisaria a pessoa.
      if (!stream.started && error instanceof ApiError) this.events?.refused(error);
      return;
    }
    if (error instanceof ApiError) return this.refuse(run, error);
    if (stream.started || !asked) return this.lose(run);
    const found = await this.find(run, asked).catch(() => undefined);
    if (this.run !== run) return;
    if (found) return this.adopt(run, found);
    // Sem internet nem para conferir: se a pessoa mandar a mesma pergunta, a conferência vem antes.
    if (found === undefined) this.unsure = run;
    this.refuse(run, run.stopWanted ? undefined : error);
  }

  /** O servidor tem a pergunta: a tela passa a acompanhar a conversa guardada. */
  private adopt(run: Run, found: Conversation) {
    this.set({ id: found.chat.id });
    this.lose(run);
    this.receive(found);
    if (run.stopWanted) this.stop();
  }

  /** A ligação caiu antes de o servidor confirmar: a pergunta foi guardada? Ela nunca é mandada de novo sozinha. */
  private async find(run: Run, { question, at }: NonNullable<Run['asked']>): Promise<Conversation | null> {
    const { id } = this.state;
    if (id) {
      const conversation = await this.server.load(id);
      return questionsIn(conversation.messages) > questionsIn(run.before) ? conversation : null;
    }
    const createdAt = (chat: Chat) => Date.parse(chat.createdAt ?? '') || 0;
    const [newest] = (await this.server.list()).sort((a, b) => createdAt(b) - createdAt(a));
    if (!newest || at - createdAt(newest) > CLOCK_SKEW_MS) return null;
    const conversation = await this.server.load(newest.id);
    const [first, ...others] = conversation.messages;
    const same =
      first?.content.trim() === question.content.trim() && first.skill === (question.skill?.id ?? null);
    return same && !questionsIn(others) ? conversation : null;
  }

  /** O servidor não aceitou o pedido: a tela volta a como estava. */
  private refuse(run: Run, error?: unknown) {
    this.run = null;
    this.set({ link: 'idle', messages: run.before });
    this.events?.refused(error, run.asked?.question);
    // Os cartões podem ter expirado ou sido respondidos em outro aparelho.
    if (this.state.id && !run.asked) this.events?.reload(this.state.id);
  }
}
