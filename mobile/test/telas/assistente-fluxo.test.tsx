import {
  answer,
  approval,
  chat,
  conversation,
  DEADLINE,
  frame,
  LiveAnswer,
  question,
  tool,
} from '../dados/assistente';
import type { ConversationServer } from '@/features/assistente/api';
import { LiveConversation } from '@/features/assistente/conversation';
import { isAnswering, type Question } from '@/features/assistente/conversationState';
import { EMPTY } from '@/features/assistente/draft';
import { parseFrame, readStream, type StreamEvent, type StreamResponse } from '@/features/assistente/stream';
import type { Conversation, Message, SendBody } from '@/features/assistente/types';
import { ApiError } from '@/lib/errors';

// A resposta que chega aos poucos e o que acontece quando a ligação falha, sem tela nem servidor.

const ASKED = question('Quais prazos vencem?');
const START: StreamEvent = { type: 'start', chat: chat(), message: ASKED };
const done = (message: Message): StreamEvent => ({ type: 'done', message, chat: chat() });
const ask = (content = 'Quais prazos vencem?', changes: Partial<Question> = {}): Question => ({
  ...EMPTY,
  content,
  ...changes,
});

/** Uma conversa ligada a um servidor de mentira; cada pedido usa a próxima resposta de `answers`. */
function open(id: string | null = null, answers: (LiveAnswer | Error)[] = [new LiveAnswer()]) {
  const queue = [...answers];
  const bodies: unknown[] = [];
  const server = {
    stream: jest.fn(async (_path: string, body: unknown, signal: AbortSignal) => {
      bodies.push(body);
      const next = queue.shift();
      if (!next) throw new Error('Pedido a mais');
      if (next instanceof Error) throw next;
      const chunks = next.chunks();
      const aborted = new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('Cancelado'))),
      );
      aborted.catch(() => undefined);
      return {
        body: { getReader: () => ({ read: () => Promise.race([chunks.next(), aborted]) }) },
        text: async () => '',
      } as unknown as StreamResponse;
    }),
    load: jest.fn(async (): Promise<Conversation> => conversation([])),
    list: jest.fn(async () => [chat()]),
    stop: jest.fn(async () => undefined),
  };
  const events = {
    refused: jest.fn(),
    changed: jest.fn(),
    saved: jest.fn(),
    reload: jest.fn(),
    wrote: jest.fn(),
  };
  const live = new LiveConversation(id, server as unknown as ConversationServer);
  const disconnect = live.connect(events);
  const signal = () => server.stream.mock.lastCall![2];
  const last = () => live.getState().messages.at(-1)!;
  const send = (what: Question = ask(), extra: Partial<SendBody> = {}) =>
    live.send(what, async () => ({ content: what.content, ...extra }));
  return { live, server, events, bodies, disconnect, signal, last, send };
}

/** Deixa os pedaços que já chegaram serem lidos e o texto entrar na tela. */
const settle = (ms = 100) => jest.advanceTimersByTimeAsync(ms);
const textOf = (message: Message) =>
  message.parts.map((part) => (part.type === 'text' ? part.text : '')).join('');

beforeEach(() => jest.useFakeTimers({ now: Date.parse('2026-12-22T17:33:00Z') }));
afterEach(() => jest.useRealTimers());

describe('leitura dos eventos', () => {
  const read = async (...chunks: Uint8Array[]) => {
    const live = new LiveAnswer();
    chunks.forEach((chunk) => live.bytes(chunk));
    live.end();
    const events: StreamEvent[] = [];
    const iterator = live.chunks();
    await readStream(
      { body: { getReader: () => ({ read: () => iterator.next() }) } } as unknown as StreamResponse,
      (event) => events.push(event),
    );
    return events;
  };
  const encode = (text: string) => new TextEncoder().encode(text);

  test('um pedaço pode acabar no meio de uma letra acentuada ou de um bloco', async () => {
    const bytes = encode(frame({ type: 'text', text: 'Citação' }) + frame({ type: 'text', text: ' válida' }));
    const cedilla = bytes.indexOf(0xc3) + 1;
    for (const cut of [cedilla, 3, bytes.length - 1])
      expect(await read(bytes.slice(0, cut), bytes.slice(cut))).toEqual([
        { type: 'text', text: 'Citação' },
        { type: 'text', text: ' válida' },
      ]);
  });

  test('sinal de vida, evento novo e bloco estragado são ignorados; o último pode vir sem a linha vazia', async () => {
    expect(
      await read(
        encode(
          ': ping\n\nevent: novidade\ndata: {}\n\nevent: text\ndata: {"text":\n\nevent: text\r\ndata: {"text":"ok"}\r\n\r\nevent: text\ndata: {"text":"fim"}',
        ),
      ),
    ).toEqual([
      { type: 'text', text: 'ok' },
      { type: 'text', text: 'fim' },
    ]);
    expect(parseFrame('data: {"text":"sem nome"}')).toBeNull();
  });

  test('sem leitura aos poucos, a resposta inteira é lida do texto', async () => {
    const events: StreamEvent[] = [];
    const text = async () => frame({ type: 'text', text: 'tudo' });
    await readStream({ body: null, text } as unknown as StreamResponse, (event) => events.push(event));
    expect(events).toEqual([{ type: 'text', text: 'tudo' }]);
  });
});

describe('uma pergunta', () => {
  test('mostra a pergunta na hora, monta a resposta e troca pela gravada', async () => {
    const stream = new LiveAnswer();
    const { live, bodies, events, last, send } = open(null, [stream]);
    send(ask('Quais prazos vencem?'), { skill: null });
    expect(live.getState().messages.map((message) => message.role)).toEqual(['USER', 'ASSISTANT']);
    expect(isAnswering(live.getState())).toBe(true);
    // Uma pergunta por vez.
    send();
    await settle();
    expect(bodies).toEqual([{ content: 'Quais prazos vencem?', skill: null, chatId: null }]);

    const keys = live.getState().messages.map(live.keyOf);
    stream.push(START, { type: 'tool', index: 0, name: 'listar_prazos', label: 'Consultando prazos' });
    await settle();
    expect(live.getState()).toMatchObject({ id: 'c1', chat: { title: 'Prazos da semana' } });
    expect(events.changed).toHaveBeenCalled();
    stream.push(
      { type: 'tool_done', index: 0, summary: '2 resultados' },
      { type: 'text', text: '\n\nEncontrei ' },
      { type: 'text', text: '**2 prazos**.' },
      { type: 'proposal', proposal: DEADLINE },
    );
    await settle();
    expect(last()).toMatchObject({
      status: 'STREAMING',
      parts: [{ summary: '2 resultados' }, { type: 'text', text: 'Encontrei **2 prazos**.' }],
      proposals: [{ title: 'Contestação' }],
    });

    const saved = answer('Encontrei **2 prazos**.', { id: 'r9' });
    stream.push(done(saved));
    await settle();
    // A caixa destrava já, com a ligação ainda aberta à espera do título.
    expect(live.getState().link).toBe('idle');
    expect(last()).toEqual(saved);
    expect(events.saved).toHaveBeenLastCalledWith({ chat: chat(), messages: live.getState().messages });
    // Na tela, as mensagens continuam sendo as mesmas.
    expect(live.getState().messages.map(live.keyOf)).toEqual(keys);

    stream.push({ type: 'chat', chat: chat({ title: 'Prazos de dezembro' }) });
    stream.end();
    await settle();
    expect(live.getState().chat?.title).toBe('Prazos de dezembro');
    expect(events.saved.mock.lastCall[0].chat.title).toBe('Prazos de dezembro');
    expect(events.refused).not.toHaveBeenCalled();
  });

  test('as partes seguem a posição que têm no servidor', async () => {
    const stream = new LiveAnswer();
    const { last, send } = open(null, [stream]);
    send();
    // O servidor conta a parte 0, que não mandou; a tela não pode trocar uma consulta pela outra.
    stream.push(
      START,
      { type: 'tool', index: 1, name: 'a', label: 'A' },
      { type: 'tool', index: 2, name: 'b', label: 'B' },
      { type: 'tool_done', index: 2, summary: 'segunda' },
      { type: 'tool_done', index: 1, summary: 'primeira' },
    );
    await settle();
    expect(last().parts).toMatchObject([{ summary: 'primeira' }, { summary: 'segunda' }]);
  });

  test('os cartões deixados para trás são descartados', async () => {
    const { live, send } = open('c1');
    const waiting = answer('', { parts: [tool('criar_atividade', 'x', 'x', approval())] });
    live.receive(conversation([ASKED, waiting]));
    send(ask('Deixa para lá'));
    expect(live.getState().messages[1].parts).toMatchObject([{ approval: { state: 'skipped' } }]);
  });

  test('recusada antes de começar, a tela volta a como estava e a pergunta volta para a caixa', async () => {
    const refusal = new ApiError(429, 'RATE_LIMITED', 'Muitas tentativas. Aguarde e tente novamente.');
    const { live, events, send } = open('c1', [refusal]);
    live.receive(conversation([ASKED, answer('Feito.')]));
    const before = live.getState().messages;
    const asked = ask('E agora?');
    send(asked);
    await settle();
    expect(live.getState()).toMatchObject({ link: 'idle', messages: before });
    expect(events.refused).toHaveBeenCalledWith(refusal, asked);
  });

  test('anexo que não abre também devolve a pergunta', async () => {
    const { live, server, events } = open();
    const asked = ask('Leia');
    live.send(asked, async () => {
      throw new ApiError(0, 'ATTACHMENTS_UNREADABLE', 'Não foi possível ler os arquivos anexados.');
    });
    await settle();
    expect(server.stream).not.toHaveBeenCalled();
    expect(events.refused.mock.lastCall[1]).toBe(asked);
    expect(live.getState().messages).toEqual([]);
  });

  test('a falha no meio guarda o que chegou, com o motivo do app e não o do servidor', async () => {
    const stream = new LiveAnswer();
    const { last, send } = open(null, [stream]);
    send();
    stream.push(START, {
      type: 'error',
      code: 'RATE_LIMITED',
      assistant: answer('Parte', { status: 'FAILED', error: 'A conta da Anthropic atingiu o limite.' }),
    });
    await settle();
    expect(last()).toMatchObject({
      status: 'FAILED',
      failure: 'O Assistente está com muitos pedidos agora. Tente de novo em alguns minutos.',
    });
  });
});

describe('quando a ligação cai', () => {
  const partial: StreamEvent[] = [START, { type: 'text', text: 'Encontrei ' }];

  test.each([
    ['a rede falha', (stream: LiveAnswer) => stream.fail()],
    ['o corpo acaba sem o fim', (stream: LiveAnswer) => stream.end()],
  ])('%s: mantém o texto e acompanha a resposta no servidor', async (_, drop) => {
    const stream = new LiveAnswer();
    const { live, events, last, send, server } = open(null, [stream]);
    send();
    stream.push(...partial);
    await settle();
    const key = live.keyOf(last());
    drop(stream);
    await settle();
    expect(live.getState().link).toBe('lost');
    expect(textOf(last())).toBe('Encontrei ');
    expect(events.reload).toHaveBeenCalledWith('c1');
    expect(events.refused).not.toHaveBeenCalled();

    live.receive(conversation([ASKED, answer('Encontrei 2', { status: 'STREAMING', live: true, id: 'r9' })]));
    expect(live.getState().link).toBe('idle');
    expect(isAnswering(live.getState())).toBe(true);
    expect(live.keyOf(last())).toBe(key);
    live.receive(conversation([ASKED, answer('Encontrei 2 prazos.', { id: 'r9' })]));
    expect(isAnswering(live.getState())).toBe(false);
    expect(live.keyOf(last())).toBe(key);
    expect(server.stream).toHaveBeenCalledTimes(1);
  });

  test('a resposta que o servidor ainda não guardou continua na tela, e depois de um tempo é dada como perdida', async () => {
    const stream = new LiveAnswer();
    const { live, last, send } = open(null, [stream]);
    send();
    stream.push(...partial);
    await settle();
    stream.fail();
    await settle();
    live.receive(conversation([ASKED]));
    expect(live.getState().link).toBe('lost');
    await settle(21_000);
    live.receive(conversation([ASKED]));
    expect(live.getState().link).toBe('idle');
    expect(last()).toMatchObject({ status: 'FAILED', parts: [{ text: 'Encontrei ' }] });
  });

  test('antes de começar, procura a pergunta no servidor e nunca a envia de novo', async () => {
    const { live, events, server, last, send } = open('c1', [new TypeError('Network request failed')]);
    live.receive(conversation([ASKED, answer('Feito.')]));
    const second = question('E amanhã?', { id: 'p2' });
    server.load.mockResolvedValue(
      conversation([
        ASKED,
        answer('Feito.'),
        second,
        answer('', { id: 'r2', status: 'STREAMING', live: true }),
      ]),
    );
    send(ask('E amanhã?'));
    await settle();
    expect(last()).toMatchObject({ id: 'r2', status: 'STREAMING' });
    expect(events.refused).not.toHaveBeenCalled();
    expect(server.stream).toHaveBeenCalledTimes(1);
  });

  test('se o servidor não a recebeu, ela volta para a caixa', async () => {
    const failure = new TypeError('Network request failed');
    const { live, events, server, send } = open('c1', [failure]);
    const stored = [ASKED, answer('Feito.')];
    live.receive(conversation(stored));
    server.load.mockResolvedValue(conversation(stored));
    const asked = ask('E amanhã?');
    send(asked);
    await settle();
    expect(events.refused).toHaveBeenCalledWith(failure, asked);
    expect(live.getState().messages).toHaveLength(2);
  });

  test('numa conversa nova, reconhece a que acabou de ser criada com a mesma pergunta', async () => {
    const { live, server, events, send } = open(null, [new TypeError('Network request failed')]);
    server.list.mockResolvedValue([
      chat({ id: 'antiga', createdAt: '2026-12-20T10:00:00+00:00' }),
      chat({ id: 'c7', createdAt: '2026-12-22T17:33:01+00:00' }),
    ]);
    server.load.mockResolvedValue(conversation([ASKED, answer('Feito.')], { id: 'c7' }));
    send();
    await settle();
    expect(server.load).toHaveBeenCalledWith('c7');
    expect(live.getState()).toMatchObject({ id: 'c7', link: 'idle' });
    expect(events.refused).not.toHaveBeenCalled();
  });

  test('o espaço que o teclado deixa no fim não impede de reconhecê-la', async () => {
    const { live, server, events, send } = open(null, [new TypeError('Network request failed')]);
    server.list.mockResolvedValue([chat({ id: 'c7', createdAt: '2026-12-22T17:33:01+00:00' })]);
    server.load.mockResolvedValue(conversation([ASKED, answer('Feito.')], { id: 'c7' }));
    send(ask('Quais prazos vencem? '));
    await settle();
    expect(live.getState()).toMatchObject({ id: 'c7' });
    expect(events.refused).not.toHaveBeenCalled();
  });

  test('sem internet nem para conferir, a mesma pergunta só sai de novo se o servidor não a tiver', async () => {
    const failure = new TypeError('Network request failed');
    const again = new LiveAnswer();
    const { live, server, events, last, send } = open(null, [failure, again]);
    server.list.mockRejectedValueOnce(failure);
    const asked = ask();
    send(asked);
    await settle();
    expect(events.refused).toHaveBeenCalledWith(failure, asked);

    // A internet volta depois de um tempo. O servidor tinha recebido a pergunta, e a resposta já está lá.
    await settle(10 * 60_000);
    server.list.mockResolvedValue([chat({ id: 'c7', createdAt: '2026-12-22T17:33:01+00:00' })]);
    server.load.mockResolvedValue(conversation([ASKED, answer('Dois prazos.')], { id: 'c7' }));
    send(asked);
    await settle();
    expect(server.stream).toHaveBeenCalledTimes(1);
    expect(live.getState()).toMatchObject({ id: 'c7', link: 'idle' });
    expect(textOf(last())).toBe('Dois prazos.');

    // Perguntar outra vez, agora de propósito, manda de novo.
    send(asked);
    await settle();
    expect(server.stream).toHaveBeenCalledTimes(2);
  });

  test('conferida e não encontrada, a pergunta segue', async () => {
    const failure = new TypeError('Network request failed');
    const again = new LiveAnswer();
    const { server, last, send } = open(null, [failure, again]);
    server.list.mockRejectedValueOnce(failure);
    const asked = ask();
    send(asked);
    await settle();
    server.list.mockResolvedValue([]);
    send(asked);
    again.push(START, done(answer('Feito.')));
    await settle();
    expect(server.stream).toHaveBeenCalledTimes(2);
    expect(textOf(last())).toBe('Feito.');
  });

  test('uma conversa parecida, mas antiga, não é confundida com a nova', async () => {
    const { live, server, events, send } = open(null, [new TypeError('Network request failed')]);
    server.list.mockResolvedValue([chat({ createdAt: '2026-12-20T10:00:00+00:00' })]);
    send();
    await settle();
    expect(server.load).not.toHaveBeenCalled();
    expect(events.refused).toHaveBeenCalled();
    expect(live.getState()).toMatchObject({ id: null, messages: [] });
  });

  test('sem nenhum sinal por muito tempo, ou de volta ao app, passa a reler a conversa', async () => {
    const stream = new LiveAnswer();
    const { live, events, signal, send } = open(null, [stream]);
    send();
    stream.push(...partial);
    await settle();
    await settle(44_000);
    expect(live.getState().link).toBe('receiving');
    await settle(2_000);
    expect(live.getState().link).toBe('lost');
    expect(signal().aborted).toBe(true);
    expect(events.reload).toHaveBeenCalledTimes(1);
  });

  test('acordar o app troca a ligação velha pela leitura', async () => {
    const stream = new LiveAnswer();
    const { live, send } = open(null, [stream]);
    live.wake();
    expect(live.getState().link).toBe('idle');
    send();
    stream.push(...partial);
    await settle();
    live.wake();
    expect(live.getState().link).toBe('lost');
  });
});

describe('parar', () => {
  test('guarda o que chegou, avisa o servidor e relê a conversa', async () => {
    const stream = new LiveAnswer();
    const { live, server, events, last, send } = open(null, [stream]);
    send();
    stream.push(START, { type: 'text', text: 'Encontrei ' });
    await settle(20);
    live.stop();
    expect(last()).toMatchObject({ status: 'STOPPED', parts: [{ text: 'Encontrei ' }] });
    expect(live.getState().link).toBe('idle');
    await settle();
    expect(server.stop).toHaveBeenCalledWith('c1');
    expect(events.reload).not.toHaveBeenCalled();
    await settle(1200);
    expect(events.reload).toHaveBeenCalledWith('c1');
    // O servidor ainda não gravou a resposta: ela continua na tela.
    live.receive(conversation([ASKED]));
    expect(last()).toMatchObject({ status: 'STOPPED' });
  });

  test('antes do começo, espera o servidor ter a pergunta', async () => {
    const stream = new LiveAnswer();
    const { live, server, last, send } = open(null, [stream]);
    send();
    await settle();
    live.stop();
    await settle();
    expect(server.stop).not.toHaveBeenCalled();
    stream.push(START);
    await settle();
    expect(server.stop).toHaveBeenCalledWith('c1');
    expect(last().status).toBe('STOPPED');
  });

  test('sem começo em 3 segundos, desiste, e a pergunta volta sem aviso de erro', async () => {
    const { live, server, events, send } = open(null, [new LiveAnswer()]);
    server.list.mockResolvedValue([]);
    const asked = ask();
    send(asked);
    await settle();
    live.stop();
    await settle(3100);
    expect(events.refused).toHaveBeenCalledWith(undefined, asked);
    expect(live.getState().messages).toEqual([]);
  });

  test('a resposta que só o servidor escreve também para', async () => {
    const { live, server, events, last } = open('c1');
    live.receive(conversation([ASKED, answer('Enc', { status: 'STREAMING', live: true })]));
    live.stop();
    expect(last().status).toBe('STOPPED');
    await settle(10);
    expect(server.stop).toHaveBeenCalledWith('c1');
    expect(events.reload).toHaveBeenCalledWith('c1');
  });
});

describe('refazer e confirmar', () => {
  test('refazer tira a última resposta e não manda a pergunta outra vez', async () => {
    const stream = new LiveAnswer();
    const { live, server, bodies, last } = open('c1', [stream]);
    live.receive(conversation([ASKED, answer('Antiga')]));
    live.regenerate({ deep: true });
    expect(live.getState().messages).toHaveLength(2);
    expect(last()).toMatchObject({ status: 'STREAMING', parts: [] });
    await settle();
    expect(server.stream.mock.lastCall![0]).toBe('/captain/chat/messages');
    expect(bodies).toEqual([{ chatId: 'c1', regenerate: true, deep: true }]);
    stream.push(done(answer('Nova', { id: 'r2' })));
    await settle();
    expect(textOf(last())).toBe('Nova');
  });

  const two = () =>
    answer('', {
      parts: [
        { type: 'text', text: 'Vou criar.' },
        tool('criar_atividade', 'Preparando', 'Aguardando', approval()),
        tool(
          'excluir_atividade',
          'Preparando',
          'Aguardando',
          approval({ callId: 'chamada-2', danger: true }),
        ),
      ],
    });
  const DECISIONS = [
    { callId: 'chamada-1', approved: true },
    { callId: 'chamada-2', approved: false },
  ];

  test('as decisões seguem juntas, a mesma resposta continua e a alteração gravada é avisada uma vez', async () => {
    const stream = new LiveAnswer();
    const { live, server, bodies, events, last } = open('c1', [stream]);
    live.receive(conversation([ASKED, two()]));
    live.decide('r1', DECISIONS);
    expect(live.getState().resuming).toBe('Gravando o que você autorizou');
    await settle();
    expect(server.stream.mock.lastCall![0]).toBe('/captain/chat/messages/r1/decide');
    expect(bodies).toEqual([{ decisions: DECISIONS }]);
    const made = approval({ state: 'done', result: { label: 'Ligar', href: '?activity=a1' } });
    const refused = approval({ callId: 'chamada-2', state: 'denied', danger: true });
    stream.push(
      { type: 'approval', index: 1, summary: 'Feito', approval: made },
      { type: 'approval', index: 2, summary: 'Você recusou', approval: refused },
      { type: 'text', text: 'Pronto.' },
    );
    await settle();
    expect(last().parts).toMatchObject([
      { text: 'Vou criar.' },
      { approval: { state: 'done' } },
      { approval: { state: 'denied' } },
      { text: 'Pronto.' },
    ]);
    stream.push(done(last()));
    await settle();
    live.receive(conversation([ASKED, last()]));
    expect(events.wrote.mock.calls).toEqual([['criar_atividade']]);
  });

  test('só com recusas, a espera diz outra coisa', () => {
    const { live } = open('c1');
    live.receive(conversation([ASKED, two()]));
    live.decide('r1', [{ callId: 'chamada-1', approved: false }]);
    expect(live.getState().resuming).toBe('Retomando a resposta');
  });

  test('confirmação que não vale mais: o cartão volta, a pessoa é avisada e a conversa é relida', async () => {
    const expired = new ApiError(
      422,
      'CAPTAIN_APPROVAL_EXPIRED',
      'A confirmação expirou e nada foi gravado.',
    );
    const { live, events, last } = open('c1', [expired]);
    live.receive(conversation([ASKED, two()]));
    live.decide('r1', DECISIONS);
    await settle();
    expect(last()).toMatchObject({ status: 'OK', parts: [{}, { approval: { state: 'requested' } }, {}] });
    expect(events.refused).toHaveBeenCalledWith(expired, undefined);
    expect(events.reload).toHaveBeenCalledWith('c1');
  });

  test('alterações de antes de a conversa abrir não são avisadas de novo', () => {
    const { live, events } = open('c1');
    const stored = answer('', { parts: [tool('criar_contato', 'x', 'Feito', approval({ state: 'done' }))] });
    live.receive(conversation([ASKED, stored]));
    expect(events.wrote).not.toHaveBeenCalled();
  });
});

describe('sair da conversa', () => {
  test('fecha a ligação só depois de o servidor ter a pergunta', async () => {
    const stream = new LiveAnswer();
    const { disconnect, signal, send, server } = open(null, [stream]);
    send();
    await settle();
    disconnect();
    expect(signal().aborted).toBe(false);
    stream.push(START);
    await settle();
    expect(signal().aborted).toBe(true);
    // Sair não interrompe a resposta: ela termina no servidor.
    expect(server.stop).not.toHaveBeenCalled();
  });

  test('a recusa que chega depois da saída ainda é contada à pessoa', async () => {
    const refusal = new ApiError(402, 'PLAN_LIMIT_REACHED', 'Sem créditos');
    const { disconnect, events, send } = open(null, [refusal]);
    send();
    disconnect();
    await settle();
    expect(events.refused).toHaveBeenCalledWith(refusal);
  });

  test('os arquivos enviados nesta tela continuam com a miniatura', async () => {
    const stream = new LiveAnswer();
    const { live, send } = open(null, [stream]);
    const photo = { uri: 'file:///recibo.jpg', name: 'recibo.jpg', mime: 'image/jpeg', size: 1000 };
    const stored = { type: 'attachment' as const, name: 'recibo.jpg', mime: 'image/jpeg', size: 1000 };
    send(ask('Leia', { files: [photo] }));
    const asked = question('Leia', { parts: [stored] });
    stream.push({ ...START, message: asked } as StreamEvent, done(answer('Lido.')));
    await settle();
    expect(live.getState().messages[0].parts).toMatchObject([{ uri: 'file:///recibo.jpg' }]);
    live.receive(conversation([asked, answer('Lido.')]));
    expect(live.getState().messages[0].parts).toMatchObject([{ uri: 'file:///recibo.jpg' }]);
  });
});
