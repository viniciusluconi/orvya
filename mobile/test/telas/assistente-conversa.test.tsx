import { ActionSheetIOS } from 'react-native';
import {
  answer,
  approval,
  ASKED,
  chat,
  connected,
  conversation,
  DEADLINE,
  lastBody,
  LiveAnswer,
  messageBox,
  NO_CREDITS,
  NOTICE,
  openAssistant,
  openSaved,
  press,
  question,
  SEND,
  status,
  tool,
  type,
} from '../dados/assistente';
import { chooseFromMenus } from '../dados/processos';
import { fireEvent, person, Refusal, screen, server, waitFor, within } from '../telas';

afterEach(async () => {
  await connected(true);
  jest.restoreAllMocks();
});

describe('conversa guardada', () => {
  const READ = answer('O processo está **ativo**.', {
    parts: [
      tool('buscar_processos', 'Buscando processos', '1 resultado'),
      { type: 'text', text: 'O processo está **ativo**.' },
    ],
  });

  test('mostra a pergunta com o que foi citado, as etapas, a resposta e as continuações', async () => {
    await openSaved(
      [
        question('Resuma', {
          skill: 'resumo',
          mentions: [{ type: 'matter', id: 'm1', label: 'Marina x Horizonte' }],
          parts: [{ type: 'attachment', name: 'recibo.pdf', mime: 'application/pdf', size: 2048 }],
        }),
        READ,
      ],
      { [SEND]: () => new LiveAnswer().stream },
    );
    expect(await screen.findByText('Resuma')).toBeTruthy();
    expect(screen.getByText('/Resumir processo')).toBeTruthy();
    expect(screen.getByLabelText(/^Arquivo anexado: recibo\.pdf, PDF/)).toBeTruthy();
    expect(screen.getByText('Buscou processos · 1 resultado')).toBeTruthy();
    expect(screen.getByText('Ativou habilidade: Resumir processo')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Marina x Horizonte'));
    expect(screen).toHavePathname('/processos/m1');
    expect(server.missing).toEqual([]);
  });

  test('uma continuação tocada segue como pergunta e não apaga o que está na caixa', async () => {
    await openSaved([ASKED, READ], { [SEND]: () => new LiveAnswer().stream });
    await screen.findByText('Sugestões');
    await type('Rascunho');
    await fireEvent.press(screen.getByText('Recomende os próximos passos práticos'));
    await waitFor(() =>
      expect(lastBody()).toEqual({
        chatId: 'c1',
        content: 'Recomende os próximos passos práticos',
        mentions: [],
        skill: null,
      }),
    );
    expect(messageBox().props.value).toBe('Rascunho');
    // Enquanto ela responde, não há outra continuação para tocar.
    expect(screen.queryByText('Sugestões')).toBeNull();
  });

  test('refaz a última resposta', async () => {
    await openSaved([ASKED, READ], { [SEND]: () => new LiveAnswer().stream });
    await press('Refazer a resposta');
    await waitFor(() => expect(lastBody()).toEqual({ chatId: 'c1', regenerate: true }));
    expect(await screen.findByText('Pensando…')).toBeTruthy();
  });

  test('acompanha a resposta que o servidor ainda escreve, até ela terminar, e para quando pedem', async () => {
    let current = conversation([ASKED, answer('Encontrei', { status: 'STREAMING', live: true })]);
    await openAssistant('/assistente/c1', {
      'GET /captain/chats/c1': () => current,
      'POST /captain/chats/c1/stop': undefined,
    });
    expect(await screen.findByText('Encontrei')).toBeTruthy();
    expect(screen.getByLabelText('Parar a resposta')).toBeTruthy();
    current = conversation([ASKED, answer('Encontrei 2 prazos.')]);
    expect(await screen.findByText('Encontrei 2 prazos.', {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByLabelText('Enviar')).toBeTruthy();
    const reads = server.sent('GET /captain/chats/c1').length;
    expect(reads).toBe(2);
  });

  test('parar avisa o servidor e deixa o que chegou', async () => {
    await openAssistant('/assistente/c1', {
      'GET /captain/chats/c1': conversation([
        ASKED,
        answer('Encontrei', { status: 'STREAMING', live: true }),
      ]),
      'POST /captain/chats/c1/stop': undefined,
    });
    await press('Parar a resposta');
    expect(await screen.findByText('Resposta interrompida.')).toBeTruthy();
    expect(server.sent('POST /captain/chats/c1/stop')).toHaveLength(1);
  });

  test('a falha guardada não mostra o texto do servidor e oferece tentar de novo', async () => {
    await openSaved(
      [ASKED, answer('', { status: 'FAILED', error: 'A conta da Anthropic atingiu o limite de uso.' })],
      { [SEND]: () => new LiveAnswer().stream },
    );
    expect(await screen.findByText('O Assistente não conseguiu responder agora.')).toBeTruthy();
    expect(screen.queryByText(/Anthropic/)).toBeNull();
    await fireEvent.press(screen.getByText('Tentar de novo'));
    await waitFor(() => expect(lastBody()).toMatchObject({ regenerate: true }));
  });

  test('conversa que não existe mais explica e deixa começar outra', async () => {
    await openAssistant('/assistente/c1', { 'GET /captain/chats/c1': new Refusal(404, 'NOT_FOUND') });
    expect(await screen.findByText('Conversa não encontrada')).toBeTruthy();
    expect(screen.queryByLabelText('Mensagem para o Assistente')).toBeNull();
    await fireEvent.press(screen.getByText('Começar uma conversa'));
    expect(await screen.findByText('Como posso ajudar, Carla?')).toBeTruthy();
  });

  test('sem conseguir abrir, mostra o erro e tenta de novo', async () => {
    let fails = true;
    await openAssistant('/assistente/c1', {
      'GET /captain/chats/c1': () =>
        fails ? new Refusal(500, 'INTERNAL', 'Tente mais tarde.') : conversation([ASKED, READ]),
    });
    expect(await screen.findByText('Não foi possível abrir a conversa.')).toBeTruthy();
    fails = false;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Quais prazos vencem?')).toBeTruthy();
  });

  test('uma conversa longa abre com as últimas mensagens e traz as anteriores a pedido', async () => {
    const many = Array.from({ length: 20 }, (_, n) => [
      question(`Pergunta ${n + 1}`, { id: `p${n}` }),
      answer(`Resposta ${n + 1}`, { id: `r${n}` }),
    ]).flat();
    await openSaved(many);
    expect(await screen.findByText('Resposta 20')).toBeTruthy();
    expect(screen.queryByText('Pergunta 1')).toBeNull();
    await fireEvent.press(screen.getByText('Mostrar mensagens anteriores'));
    expect(screen.getByText('Pergunta 1')).toBeTruthy();
    expect(screen.queryByText('Mostrar mensagens anteriores')).toBeNull();
  });

  test('o menu renomeia, fixa e exclui a conversa', async () => {
    const menus = chooseFromMenus('Renomear', 'Fixar', 'Excluir');
    let saved = chat();
    await openSaved([ASKED, READ], {
      'GET /captain/chats/c1': () => ({ chat: saved, messages: [ASKED, READ] }),
      'PATCH /captain/chats/c1': (request: { body: Partial<typeof saved> }) =>
        (saved = { ...saved, ...request.body }),
      'DELETE /captain/chats/c1': undefined,
    });
    await screen.findByText('Quais prazos vencem?');
    await press('Opções da conversa');
    expect(menus[0]).toEqual(['Conversas', 'Fixar', 'Renomear', 'Excluir']);
    await fireEvent.changeText(await screen.findByLabelText('Nome da conversa'), 'Prazos de dezembro ');
    await fireEvent.press(screen.getByText('Salvar'));
    await waitFor(() => expect(lastBody('PATCH /captain/chats/c1')).toEqual({ title: 'Prazos de dezembro' }));
    await press('Opções da conversa');
    await waitFor(() => expect(lastBody('PATCH /captain/chats/c1')).toEqual({ pinned: true }));

    const { Alert } = jest.requireActual('react-native');
    jest.spyOn(Alert, 'alert').mockImplementation((...args: unknown[]) => {
      const [title, message, buttons] = args as [string, string, { text: string; onPress: () => void }[]];
      expect(title).toBe('Excluir conversa?');
      expect(message).toBe(
        '“Prazos de dezembro” e as mensagens dela serão excluídas. Itens criados a partir dela continuam no Orvya.',
      );
      buttons.find((button) => button.text === 'Excluir')!.onPress();
    });
    await press('Opções da conversa');
    expect(await screen.findByText('Conversa excluída.')).toBeTruthy();
    expect(server.sent('DELETE /captain/chats/c1')).toHaveLength(1);
    // A tela segue numa conversa em branco, no mesmo lugar.
    expect(await screen.findByText('Como posso ajudar, Carla?')).toBeTruthy();
  });
});

describe('quando não dá para usar', () => {
  test('desligado no escritório: explica e não oferece nada', async () => {
    await openAssistant('/assistente/nova', { 'GET /captain/status': { available: false } });
    expect(await screen.findByText('O Assistente não está ativo neste escritório')).toBeTruthy();
    expect(screen.queryByLabelText('Mensagem para o Assistente')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  test('sem saber a situação, oferece tentar de novo em vez de dizer que está desligado', async () => {
    let fails = true;
    await openAssistant('/assistente/nova', {
      'GET /captain/status': () => (fails ? new Refusal(500, 'INTERNAL', 'Tente mais tarde.') : status()),
    });
    await screen.findByText('Tentar novamente');
    expect(screen.queryByText('O Assistente não está ativo neste escritório')).toBeNull();
    fails = false;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Como posso ajudar, Carla?')).toBeTruthy();
  });

  test('créditos no fim: avisa uma vez por sessão', async () => {
    await openAssistant('/assistente/nova', {
      'GET /captain/status': status({
        credits: { total: 500, used: 440, left: 60, low: true, blocked: false },
      }),
    });
    expect(
      await screen.findByText(
        'Restam 60 dos 500 créditos do Assistente neste mês. Quando acabarem, ele volta a responder no dia 1º.',
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText('Entendi'));
    await waitFor(() => expect(screen.queryByText(/^Restam 60/)).toBeNull());
  });

  test('créditos acabados: a caixa desliga, sem botão de compra, e o cartão pendente ainda pode ser respondido', async () => {
    const waiting = answer('', { parts: [tool('criar_atividade', 'x', 'x', approval())] });
    await openSaved([ASKED, waiting], {
      'GET /captain/status': NO_CREDITS,
      'POST /captain/chat/messages/r1/decide': () => new LiveAnswer().stream,
    });
    expect(await screen.findByText('O Assistente não pode responder agora')).toBeTruthy();
    expect(
      screen.getByText(
        'O limite de uso do Assistente deste mês foi atingido. Ele volta no dia 1º do próximo mês.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/comprar|contratar|plano/i)).toBeNull();
    expect(messageBox().props.editable).toBe(false);
    expect(messageBox().props.placeholder).toBe('O Assistente não está disponível agora.');
    expect(screen.getByLabelText('Habilidades')).toBeDisabled();
    expect(screen.queryByLabelText('Refazer a resposta')).toBeNull();
    await press('Pode fazer: Criar tarefa');
    await waitFor(() => expect(server.sent('POST /captain/chat/messages/r1/decide')).toHaveLength(1));
  });

  test('só para administradores: mostra o motivo, sem os botões do cartão', async () => {
    const waiting = answer('', { parts: [tool('criar_atividade', 'x', 'x', approval())] });
    await openSaved([ASKED, waiting], {
      'GET /captain/status': status({
        canUse: false,
        reason: 'Só os administradores do escritório usam o Assistente.',
      }),
    });
    expect(await screen.findByText('Só os administradores do escritório usam o Assistente.')).toBeTruthy();
    expect(await screen.findByText(/Ligar para o cliente/)).toBeTruthy();
    expect(screen.queryByText('Pode fazer')).toBeNull();
  });

  test('escritório só para consulta: lê, copia e nada mais', async () => {
    const menus = chooseFromMenus('Cancelar');
    await openSaved(
      [ASKED, answer('Pronto.', { proposals: [NOTICE, DEADLINE] })],
      {},
      { me: person({ tenant: { readOnly: true } }) },
    );
    expect(await screen.findByText('O escritório está em modo somente leitura.')).toBeTruthy();
    expect(await screen.findByLabelText('Copiar resposta')).toBeTruthy();
    expect(screen.getByLabelText('Abrir Notificação extrajudicial')).toBeTruthy();
    expect(screen.getByText('Escritório em modo somente leitura')).toBeTruthy();
    for (const gone of ['Salvar nos documentos', 'Revisar e criar'])
      expect(screen.queryByText(gone)).toBeNull();
    for (const gone of ['Nova conversa', 'Refazer a resposta'])
      expect(screen.queryByLabelText(gone)).toBeNull();
    await press('Opções da conversa');
    expect(menus[0]).toEqual(['Conversas', 'Documento desta conversa']);
    expect(ActionSheetIOS.showActionSheetWithOptions).toHaveBeenCalledTimes(1);
  });

  test('sem internet, os cartões esperam', async () => {
    const waiting = answer('', { parts: [tool('criar_atividade', 'x', 'x', approval())] });
    await openSaved([ASKED, waiting]);
    const button = await screen.findByLabelText('Pode fazer: Criar tarefa');
    await connected(false);
    expect(button).toBeDisabled();
    expect(within(screen.root!).queryByText('Reconectando…')).toBeNull();
  });
});
