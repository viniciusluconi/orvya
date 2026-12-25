import { router, type Href } from 'expo-router';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import {
  answer,
  ASKED,
  chat,
  connected,
  conversation,
  lastBody,
  LiveAnswer,
  messageBox,
  openAssistant,
  press,
  question,
  recorded,
  SEND,
  tool,
  type,
} from '../dados/assistente';
import { act, fireEvent, Refusal, screen, server, waitFor } from '../telas';

afterEach(async () => {
  await connected(true);
  jest.restoreAllMocks();
});

describe('conversa nova', () => {
  test('cumprimenta, mostra o saldo sem falar em compra e traz as sugestões', async () => {
    await openAssistant();
    expect(await screen.findByText('Como posso ajudar, Carla?')).toBeTruthy();
    expect(screen.getByText('480 de 500 créditos neste mês')).toBeTruthy();
    expect(
      screen.getByText('O Assistente pode cometer erros. Confira prazos e informações importantes.'),
    ).toBeTruthy();
    expect(await screen.findByText('Minha semana')).toBeTruthy();
    expect(screen.queryByText('Calcular um prazo')).toBeNull();
    await fireEvent.press(screen.getByText('Mostrar mais sugestões'));
    expect(screen.getByText('Calcular um prazo')).toBeTruthy();
    await fireEvent.press(screen.getByText('Mostrar menos'));
    expect(screen.queryByText('Calcular um prazo')).toBeNull();
    expect(screen.queryByText(/comprar|plano|assinar/i)).toBeNull();
    expect(server.missing).toEqual([]);
  });

  test('envia a pergunta e mostra a resposta chegando, até a gravada', async () => {
    const live = new LiveAnswer();
    const spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await openAssistant('/assistente/nova', { [SEND]: () => live.stream });
    await screen.findByText('Minha semana');
    expect(screen.getByLabelText('Enviar')).toBeDisabled();
    await type('Quais prazos vencem?');
    // Com o pedido começado, as sugestões saem do caminho.
    expect(screen.queryByText('Minha semana')).toBeNull();
    await press('Enviar');
    expect(await screen.findByText('Pensando…')).toBeTruthy();
    expect(messageBox().props.value).toBe('');
    expect(screen.getByLabelText('Parar a resposta')).toBeTruthy();
    await waitFor(() => expect(server.sent(SEND)).toHaveLength(1));
    expect(lastBody()).toEqual({ chatId: null, content: 'Quais prazos vencem?', mentions: [], skill: null });
    expect(server.sent(SEND)[0].headers.Accept).toBe('text/event-stream');

    live.push(
      { type: 'start', chat: chat({ title: 'Quais prazos vencem?' }), message: ASKED },
      { type: 'tool', index: 0, name: 'listar_prazos', label: 'Consultando prazos e audiências' },
    );
    expect(await screen.findByText('Consultando prazos e audiências')).toBeTruthy();
    live.push({ type: 'tool_done', index: 0, summary: '2 resultados' }, { type: 'text', text: 'Há **2 pra' });
    expect(await screen.findByText('2 pra')).toBeTruthy();
    expect(screen.getByText(/^Consultou prazos e audiências/)).toBeTruthy();
    expect(screen.queryByLabelText('Copiar resposta')).toBeNull();

    const final = answer('Há **2 prazos** nesta semana.', {
      parts: [
        tool('listar_prazos', 'Consultando prazos e audiências', '2 resultados'),
        { type: 'text', text: 'Há **2 prazos** nesta semana.' },
      ],
    });
    live.push(
      { type: 'done', message: final, chat: chat() },
      { type: 'chat', chat: chat({ title: 'Prazos da semana' }) },
    );
    live.end();
    expect(await screen.findByText('2 prazos')).toBeTruthy();
    expect(await screen.findByLabelText('Copiar resposta')).toBeTruthy();
    expect(screen.getByLabelText('Refazer a resposta')).toBeTruthy();
    expect(screen.getByLabelText('Enviar')).toBeTruthy();
    // Quem usa o VoiceOver sabe quando a resposta começa e quando termina.
    expect(spoken.mock.calls).toEqual([
      ['O Assistente está respondendo…'],
      ['Resposta do Assistente pronta.'],
    ]);
    expect(server.missing).toEqual([]);
  });

  test('a pergunta recusada volta para a caixa, com o motivo', async () => {
    await openAssistant('/assistente/nova', {
      [SEND]: new Refusal(429, 'RATE_LIMITED', 'Muitas tentativas. Aguarde e tente novamente.'),
    });
    await screen.findByText('Minha semana');
    await type('Quais prazos vencem?');
    await press('Enviar');
    expect(await screen.findByText('Muitas tentativas. Aguarde e tente novamente.')).toBeTruthy();
    expect(messageBox().props.value).toBe('Quais prazos vencem?');
    expect(screen.getByText('Como posso ajudar, Carla?')).toBeTruthy();
  });

  test('aberta de um processo, cita o registro, sugere perguntas sobre ele e diz de que tela veio', async () => {
    await openAssistant('/assistente/nova?processo=m1&processoNome=Marina%20x%20Horizonte', {
      [SEND]: () =>
        recorded(
          { type: 'start', chat: chat(), message: question('Resuma este processo.') },
          { type: 'done', message: answer('Resumo.'), chat: chat() },
        ),
    });
    expect(await screen.findByText('Marina x Horizonte')).toBeTruthy();
    await fireEvent.press(await screen.findByText('Resumir este processo'));
    expect(await screen.findByText('Resumo.')).toBeTruthy();
    expect(lastBody()).toEqual({
      chatId: null,
      content: 'Resuma este processo.',
      mentions: [{ type: 'matter', id: 'm1' }],
      skill: 'resumo',
      page: { path: '/app/matters/m1', full: true },
    });
    // O registro já foi com a pergunta: a caixa fica livre para a próxima.
    expect(screen.queryByLabelText('Tirar Marina x Horizonte')).toBeNull();
  });

  test('a habilidade que não precisa de mais nada é enviada no toque', async () => {
    await openAssistant('/assistente/nova', { [SEND]: () => new LiveAnswer().stream });
    await fireEvent.press(await screen.findByText('Minha semana'));
    await waitFor(() => expect(server.sent(SEND)).toHaveLength(1));
    expect(lastBody()).toMatchObject({ content: '', skill: 'agenda' });
    expect(await screen.findByLabelText('Minha semana')).toBeTruthy();
  });

  test('sem internet, dá para escrever, e o envio espera', async () => {
    await openAssistant();
    await screen.findByText('Minha semana');
    await connected(false);
    await type('Quais prazos vencem?');
    expect(screen.getByText('Sem conexão. Sua mensagem fica aqui até a internet voltar.')).toBeTruthy();
    expect(screen.getByLabelText('Enviar')).toBeDisabled();
    await connected(true);
    expect(screen.getByLabelText('Enviar')).toBeEnabled();
  });
});

describe('resposta que segue no servidor', () => {
  /** Começa uma pergunta e deixa a resposta no meio. */
  async function askHalfway() {
    const live = new LiveAnswer();
    let stored = conversation([ASKED, answer('Encontrei 2', { status: 'STREAMING', live: true })]);
    await openAssistant('/assistente/nova', {
      [SEND]: () => live.stream,
      'GET /captain/chats/c1': () => stored,
    });
    await screen.findByText('Minha semana');
    await type('Quais prazos vencem?');
    await press('Enviar');
    live.push({ type: 'start', chat: chat(), message: ASKED }, { type: 'text', text: 'Encontrei' });
    expect(await screen.findByText('Encontrei')).toBeTruthy();
    return {
      finishOnServer: () => {
        stored = conversation([ASKED, answer('Encontrei 2 prazos.')]);
      },
    };
  }

  test('a internet cai e volta: a tela avisa, reconecta e mostra a resposta pronta', async () => {
    const { finishOnServer } = await askHalfway();
    await connected(false);
    expect(
      screen.getByText('Sem conexão. A resposta continua e aparece quando a internet voltar.'),
    ).toBeTruthy();
    expect(server.sent('GET /captain/chats/c1')).toHaveLength(0);
    await connected(true);
    expect(await screen.findByText('Encontrei 2')).toBeTruthy();
    expect(screen.queryByText(/^Sem conexão/)).toBeNull();
    finishOnServer();
    expect(await screen.findByText('Encontrei 2 prazos.', {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByLabelText('Copiar resposta')).toBeTruthy();
    // A pergunta foi uma só, e sem erro para a pessoa.
    expect(server.sent(SEND)).toHaveLength(1);
    expect(screen.queryByLabelText('Fechar aviso')).toBeNull();
  });

  test('o app volta do segundo plano: a conversa é relida, em vez de esperar a ligação que o iPhone derrubou', async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
      if (event === 'change') listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
    });
    const { finishOnServer } = await askHalfway();
    const go = (state: AppStateStatus) => act(async () => listeners.forEach((listener) => listener(state)));
    await go('background');
    await go('active');
    // Um instante fora não muda nada.
    expect(server.sent('GET /captain/chats/c1')).toHaveLength(0);
    await go('background');
    const later = Date.now() + 60_000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    finishOnServer();
    await go('active');
    jest.mocked(Date.now).mockRestore();
    expect(await screen.findByText('Encontrei 2 prazos.', {}, { timeout: 4000 })).toBeTruthy();
    expect(server.sent(SEND)).toHaveLength(1);
  });

  test('sair no meio não interrompe: quem volta encontra a resposta', async () => {
    const { finishOnServer } = await askHalfway();
    await act(async () => router.replace('/perfil'));
    finishOnServer();
    await act(async () => router.replace('/assistente/c1' as Href));
    expect(await screen.findByText('Encontrei 2 prazos.')).toBeTruthy();
    expect(server.requests.some((request) => request.path.endsWith('/stop'))).toBe(false);
  });
});
