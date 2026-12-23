import { router, Stack } from 'expo-router';
import { Share, Text } from 'react-native';
import {
  answer,
  approval,
  ASKED,
  chat,
  CONFIG,
  conversation,
  DEADLINE,
  lastBody,
  LiveAnswer,
  NOTICE,
  OLD_DRAFT,
  openSaved,
  press,
  question,
  tool,
} from '../dados/assistente';
import { chooseFromMenus } from '../dados/processos';
import { act, fireEvent, openScreen, person, screen, server, waitFor } from '../telas';
import { AssistantScreen } from '@/features/assistente/AssistantScreen';
import type { Mention } from '@/features/assistente/types';
import { useActivityDraft } from '@/features/atividades/openActivityForm';
import type { ActivityDetail } from '@/features/atividades/types';
import { openFile, shareFile } from '@/lib/files';
import { storage } from '@/lib/storage';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  openFile: jest.fn(async () => undefined),
  shareFile: jest.fn(async () => undefined),
}));

afterEach(() => {
  jest.restoreAllMocks();
  storage.remove('assistente:propostas-criadas');
});

describe('o que a resposta traz', () => {
  test('dois cartões: a decisão só segue quando os dois têm resposta, e pode mudar antes', async () => {
    const waiting = answer('', {
      parts: [
        tool('criar_atividade', 'Preparando', 'Aguardando', approval()),
        tool(
          'excluir_atividade',
          'Preparando',
          'Aguardando',
          approval({
            callId: 'chamada-2',
            title: 'Excluir tarefa',
            item: 'Revisar minuta',
            danger: true,
            warning: 'Vai para a lixeira, onde fica por 30 dias.',
          }),
        ),
      ],
    });
    const live = new LiveAnswer();
    await openSaved([ASKED, waiting], {
      'POST /captain/chat/messages/r1/decide': () => live.stream,
    });
    expect(await screen.findByText('Vai para a lixeira, onde fica por 30 dias.')).toBeTruthy();
    await press('Pode fazer: Criar tarefa');
    expect(screen.getByText('Vai ser feita · responda as outras para seguir.')).toBeTruthy();
    expect(server.sent('POST /captain/chat/messages/r1/decide')).toHaveLength(0);
    await fireEvent.press(screen.getByText('Mudar'));
    expect(screen.getByText('Não vai ser feita · responda as outras para seguir.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Mudar'));
    await press('Não fazer: Excluir tarefa');
    await waitFor(() =>
      expect(lastBody('POST /captain/chat/messages/r1/decide')).toEqual({
        decisions: [
          { callId: 'chamada-1', approved: true },
          { callId: 'chamada-2', approved: false },
        ],
      }),
    );
    expect(await screen.findByText('Gravando o que você autorizou')).toBeTruthy();

    const made = approval({ state: 'done', result: { label: 'Ligar para o cliente', href: '?activity=a1' } });
    const kept = approval({ callId: 'chamada-2', state: 'denied', title: 'Excluir tarefa', danger: true });
    live.push(
      { type: 'approval', index: 0, summary: 'Feito', approval: made },
      { type: 'approval', index: 1, summary: 'Você recusou', approval: kept },
      {
        type: 'done',
        chat: chat(),
        message: answer('Pronto.', {
          parts: [
            tool('criar_atividade', 'Preparando', 'Feito', made),
            tool('excluir_atividade', 'Preparando', 'Você recusou', kept),
            { type: 'text', text: 'Pronto.' },
          ],
        }),
      },
    );
    live.end();
    expect(await screen.findByText('Pronto.')).toBeTruthy();
    expect(screen.getByText('Você recusou. Nada foi gravado.')).toBeTruthy();
    // Refazer repetiria a alteração que já foi gravada.
    expect(screen.queryByLabelText('Refazer a resposta')).toBeNull();
    await fireEvent.press(screen.getByText('Abrir Ligar para o cliente'));
    expect(screen).toHavePathname('/atividades/a1');
  });

  test('os cartões já respondidos dizem como terminaram, sem nomes técnicos', async () => {
    const ended = (state: 'failed' | 'skipped' | 'expired', error?: string) =>
      tool('emitir_cobranca', 'x', 'x', approval({ state, error, title: 'Emitir cobrança' }));
    await openSaved([
      ASKED,
      answer('', {
        parts: [
          ended('failed', 'O contato não tem CPF nem CNPJ: o provedor pode recusar a emissão.'),
          ended('failed', 'Mande o id com buscar_contatos.'),
          ended('skipped'),
          ended('expired'),
        ],
      }),
    ]);
    expect(
      await screen.findByText(
        'Não deu certo: O contato não tem CPF nem CNPJ: o banco pode recusar a emissão.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Não deu certo. Peça de novo ao Assistente.')).toBeTruthy();
    expect(screen.getByText('Ficou sem confirmação. Nada foi gravado.')).toBeTruthy();
    expect(screen.getByText('A confirmação expirou. Nada foi gravado.')).toBeTruthy();
  });

  test('a edição mostra só o valor novo, com o campo apagado como "Em branco"', async () => {
    await openSaved([
      ASKED,
      answer('', {
        parts: [
          tool(
            'atualizar_processo',
            'x',
            'x',
            approval({
              title: 'Editar processo',
              changes: [
                { label: 'Fase', before: 'Conhecimento', after: '' },
                { label: 'Observações', before: 'Contato por e-mail', after: 'Contato por WhatsApp' },
              ],
            }),
          ),
        ],
      }),
    ]);
    expect(await screen.findByText('Em branco')).toBeTruthy();
    expect(screen.getByText('WhatsApp')).toBeTruthy();
    expect(screen.queryByText(/e-mail/)).toBeNull();
  });

  test('a atividade proposta abre o formulário preenchido', async () => {
    await openSaved([ASKED, answer('Confira.', { proposals: [DEADLINE] })]);
    expect(await screen.findByText('Prazo proposto pelo Assistente')).toBeTruthy();
    expect(
      screen.getByText('11/01/2027 · Marina Prates x Construtora Horizonte · Rafael Costa'),
    ).toBeTruthy();
    await press('Revisar e criar: Contestação');
    expect(screen).toHavePathname('/atividades/nova');
    expect(screen).toHaveSearchParams(
      expect.objectContaining({
        tipo: 'DEADLINE',
        titulo: 'Contestação',
        data: '2027-01-11',
        processo: 'm1',
      }),
    );
  });

  test('a proposta já criada fica marcada, e o aparelho não guarda nada do que ela diz', async () => {
    const Form = () => {
      const { saved } = useActivityDraft();
      return <Text onPress={() => saved({ id: 'a9' } as ActivityDetail)}>Salvar</Text>;
    };
    await openScreen(
      '/assistente/c1',
      { _layout: Stack, 'assistente/[id]': AssistantScreen, 'atividades/nova': Form },
      {
        'GET /captain/status': CONFIG.status,
        'GET /captain/chat/config': CONFIG,
        'GET /captain/chats/c1': conversation([
          ASKED,
          answer('Confira.', { proposals: [{ ...DEADLINE, titleItemId: undefined }] }),
        ]),
      },
    );
    await press('Revisar e criar: Contestação');
    await fireEvent.press(await screen.findByText('Salvar'));
    await act(async () => router.back());
    expect(await screen.findByText('Criado')).toBeTruthy();
    expect(storage.get('assistente:propostas-criadas')).toEqual({ 'r1:0': 'a9' });
  });

  test('quem não pode criar prazos vê o motivo no lugar do botão', async () => {
    await openSaved(
      [ASKED, answer('Confira.', { proposals: [DEADLINE] })],
      {},
      { me: person({ membership: { profile: 'COLLABORATOR', isAdmin: false } }) },
    );
    expect(await screen.findByText('Seu perfil não permite criar prazos')).toBeTruthy();
    expect(screen.queryByText('Revisar e criar')).toBeNull();
  });

  test('o documento pronto abre, vai para outros apps e é salvo com todos os formatos', async () => {
    chooseFromMenus('PDF', 'Word');
    let saved = NOTICE;
    await openSaved([ASKED, answer('Pronto.', { proposals: [NOTICE] })], {
      'GET /captain/chats/c1': () => conversation([ASKED, answer('Pronto.', { proposals: [saved] })]),
      'POST /captain/chat/files/:token/save': () => {
        saved = { ...NOTICE, files: NOTICE.files.map((file) => ({ ...file, documentId: 'd1' })) };
        return { id: 'd1' };
      },
    });
    expect(await screen.findByText('Gerado em 22/12/2026 · PDF e Word')).toBeTruthy();
    expect(screen.getByText('Revise e valide o conteúdo antes de qualquer uso processual.')).toBeTruthy();
    await press('Abrir Notificação extrajudicial');
    expect(openFile).toHaveBeenCalledWith({
      path: '/captain/chat/files/arquivo.pdf-assinado',
      name: 'notificacao.pdf',
    });
    await press('Compartilhar Notificação extrajudicial');
    expect(shareFile).toHaveBeenCalledWith({
      path: '/captain/chat/files/arquivo.word-assinado',
      name: 'notificacao.docx',
    });
    await fireEvent.press(screen.getByText('Salvar nos documentos'));
    expect(await screen.findByText('Arquivos salvos nos documentos.')).toBeTruthy();
    expect(server.sent('POST /captain/chat/files/arquivo.pdf-assinado/save')[0].body).toEqual({
      matterId: 'm1',
      contactId: null,
      title: 'Notificação extrajudicial',
    });
    expect(server.sent('POST /captain/chat/files/arquivo.word-assinado/save')).toHaveLength(1);
    await fireEvent.press(await screen.findByText('Abrir nos documentos'));
    expect(screen).toHavePathname('/documentos/d1/editar');
  });

  test('boletos já vão sozinhos para os documentos: não há o que salvar', async () => {
    const slips = { ...NOTICE, title: 'Boletos', source: { kind: 'CHARGES' as const } };
    await openSaved([ASKED, answer('Pronto.', { proposals: [slips] })]);
    expect(await screen.findByText(/Boletos da cobrança/)).toBeTruthy();
    expect(screen.queryByText('Salvar nos documentos')).toBeNull();
    expect(screen.queryByText(/Revise e valide/)).toBeNull();
  });

  test('a minuta antiga é lida no app e vira documento', async () => {
    await openSaved([ASKED, answer('Pronto.', { proposals: [OLD_DRAFT] })], {
      'POST /documents/draft': { id: 'd2' },
    });
    await press('Abrir Minuta de acordo');
    expect(await screen.findByText('Pagamento à vista.')).toBeTruthy();
    await press('Salvar nos documentos');
    expect(await screen.findByText('Minuta salva nos documentos.')).toBeTruthy();
    expect(lastBody('POST /documents/draft')).toEqual({
      description: 'Minuta de acordo',
      contentHtml:
        '<h1>Acordo</h1><p>As partes ajustam o valor de <strong>R$ 5.000,00</strong>.</p><ol><li><p>Pagamento à vista.</p></li></ol>',
      origin: 'CAPTAIN',
      blankTemplate: false,
    });
    expect(await screen.findByText('Abrir nos documentos')).toBeTruthy();
  });

  test('as fontes abrem numa folha, com o filtro por site', async () => {
    const text =
      'O STJ entende assim.\n\n**Fontes:**\n- [Súmula 385](https://www.stj.jus.br/a)\n- [Código de Defesa do Consumidor](https://www.planalto.gov.br/b)\n';
    await openSaved([
      ASKED,
      answer(text, { parts: [tool('web_search', 'Pesquisando', 'x'), { type: 'text', text }] }),
    ]);
    await press('Ver fontes, 2');
    expect(await screen.findByText('1. Súmula 385')).toBeTruthy();
    await fireEvent.press(screen.getByText('planalto.gov.br (1)'));
    expect(screen.queryByText('1. Súmula 385')).toBeNull();
    expect(screen.getByText('2. Código de Defesa do Consumidor')).toBeTruthy();
    // No texto da resposta, a lista de fontes não se repete.
    expect(screen.queryByText('Fontes:')).toBeNull();
  });

  test('os registros citados na resposta abrem as telas do app; tabela e código têm cópia própria', async () => {
    const text = [
      '```orvya',
      'Prazo: [Réplica](?activity=a1)',
      'Vence: !!hoje!!',
      '```',
      '',
      '| Parte | Papel |',
      '|---|---|',
      '| Marina | Autora |',
      '',
      '```',
      'Olá, Marina!',
      '```',
    ].join('\n');
    await openSaved([ASKED, answer(text)]);
    expect(await screen.findByLabelText('Copiar tabela')).toBeTruthy();
    expect(screen.getByLabelText('Copiar código')).toBeTruthy();
    expect(screen.getByText('hoje')).toBeTruthy();
    await press('Prazo: Réplica');
    expect(screen).toHavePathname('/atividades/a1');
  });

  test('o que o servidor criar depois desta versão do app não derruba a conversa', async () => {
    const unknown = { type: 'NOVIDADE', title: 'Algo novo' } as unknown as typeof DEADLINE;
    await openSaved(
      [
        question('Oi', {
          mentions: [{ type: 'planilha', id: 'x', label: 'Planilha' } as unknown as Mention],
        }),
        answer('Certo.', {
          proposals: [unknown, DEADLINE],
          parts: [{ type: 'mapa' } as unknown as ReturnType<typeof tool>, { type: 'text', text: 'Certo.' }],
        }),
      ],
      { 'GET /captain/chat/config': { ...CONFIG, mentionTypes: ['matter', 'planilha'] } },
    );
    expect(await screen.findByText('Certo.')).toBeTruthy();
    expect(screen.getByText('Contestação')).toBeTruthy();
    expect(screen.queryByText('Algo novo')).toBeNull();
  });

  test('compartilha a resposta em texto corrido', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await openSaved([ASKED, answer('Há **2 prazos**, ++em dia++.')]);
    await press('Compartilhar resposta');
    expect(share).toHaveBeenCalledWith({ message: 'Há 2 prazos, em dia.' });
  });
});
