import { Stack } from 'expo-router';
import { ContactSignaturesPanel } from '@/features/assinaturas/ContactSignaturesPanel';
import { EnvelopesScreen } from '@/features/assinaturas/EnvelopesScreen';
import { addDaysIso, todayIso } from '@/lib/format';
import { CONNECTED, COUNTS, envelopeItem, pageOf } from '../dados/documentos';
import { answerAlert } from '../dados/processos';
import { chooseFromMenus, type OpenedMenu } from '../menu';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';

const COMPLETED = envelopeItem({
  id: 'e2',
  subject: 'Procuração assinada',
  status: 'completed',
  statusLabel: 'Concluído',
  progress: 100,
  waitingFor: null,
  recipientsText: 'Otávio Lemos',
  signedDocumentId: 'd5',
  completedAt: '2026-12-20T18:00:00.000Z',
});
const DRAFT = envelopeItem({
  id: 'e3',
  subject: 'Declaração',
  status: 'created',
  statusLabel: 'Rascunho',
  waitingFor: null,
  recipientsText: '',
  contact: null,
  matter: null,
});
const PAUSED = { ...CONNECTED, connected: false, status: 'RECONNECT_REQUIRED' };

const ANSWERS = {
  'GET /odsign/connection': CONNECTED,
  'GET /odsign/envelopes/counts': COUNTS,
  'GET /odsign/envelopes': pageOf([envelopeItem(), COMPLETED, DRAFT]),
};

const open = (answers: Record<string, unknown> = {}, options = {}, url = '/assinaturas') =>
  openScreen(
    url,
    { _layout: Stack, assinaturas: EnvelopesScreen },
    { ...ANSWERS, ...answers },
    { others: ['assinaturas/[id]'], ...options },
  );
const lastQuery = () => Object.fromEntries(server.sent('GET /odsign/envelopes').at(-1)!.query);
/** Só os nomes das opções de cada menu aberto. */
const optionsOf = (menus: OpenedMenu[]) => menus.map(({ options }) => options);
const menuOf = async (name: string) => fireEvent.press(await screen.findByLabelText(`Mais ações de ${name}`));

/** O nome do serviço de assinaturas nunca aparece, nem no que o VoiceOver lê. */
const expectNoProvider = () => {
  expect(screen.queryAllByText(/od\s?sign/i)).toEqual([]);
  expect(screen.queryAllByLabelText(/od\s?sign/i)).toEqual([]);
};

afterEach(() => jest.restoreAllMocks());

describe('lista de envelopes', () => {
  test('mostra a situação, quem está na vez e os vínculos, e abre os detalhes', async () => {
    await open();
    expect(await screen.findByText('Contrato de honorários — Helena')).toBeTruthy();
    expect(screen.getByText('Pendente')).toBeTruthy();
    expect(screen.getByText('Aguardando Otávio Lemos')).toBeTruthy();
    expect(screen.getByText('Para: Helena Prates, Otávio Lemos')).toBeTruthy();
    expect(screen.getByText('Concluído')).toBeTruthy();
    expect(screen.getByText('Rascunho')).toBeTruthy();
    expect(screen.getByText('Sem destinatários')).toBeTruthy();
    // O contato que já está em "Para:" não se repete.
    expect(screen.getAllByText('Helena Prates')).toHaveLength(1);
    expect(screen.getAllByText('Última alteração em 21/12/2026, 15:10')).toHaveLength(3);
    expect(lastQuery()).toEqual({
      folder: 'all',
      sender: 'all',
      sort: 'updated',
      dir: 'desc',
      period: 'all',
      limit: '30',
    });
    // Criar um envelope fica no computador.
    expect(screen.queryByText(/enviar para assinatura|copiar/i)).toBeNull();
    expectNoProvider();
    await fireEvent.press(screen.getByText('Procuração assinada'));
    expect(screen).toHavePathname('/assinaturas/e2');
    expect(server.missing).toEqual([]);
  });

  test('as abas são as situações, com as quantidades, e ficam no endereço', async () => {
    await open();
    expect(await screen.findByLabelText('Todas, 5')).toBeTruthy();
    expect(screen.getByLabelText('Expiram em breve, 1')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Excluídos, 3'));
    await waitFor(() => expect(lastQuery().folder).toBe('deleted'));
    expect(screen).toHaveSearchParams({ situacao: 'deleted' });
  });

  test('o atalho com a situação no endereço já abre nela', async () => {
    await open({ 'GET /odsign/envelopes': pageOf([]) }, {}, '/assinaturas?situacao=deleted');
    expect(await screen.findByText('Nenhum envelope excluído')).toBeTruthy();
    expect(lastQuery().folder).toBe('deleted');
    await fireEvent.press(screen.getByText('Ver todos os envelopes'));
    await waitFor(() => expect(lastQuery().folder).toBe('all'));
  });

  test('pesquisa, filtra os meus, ordena e continua do cursor', async () => {
    await open({
      'GET /odsign/envelopes': ({ query }: { query: URLSearchParams }) =>
        query.get('cursor')
          ? pageOf([DRAFT], { total: 31 })
          : pageOf([envelopeItem()], { nextCursor: '30', total: 31 }),
    });
    await screen.findByText('Contrato de honorários — Helena');
    await fireEvent(screen.getByTestId('envelopes'), 'endReached');
    expect(await screen.findByText('Declaração')).toBeTruthy();
    expect(lastQuery().cursor).toBe('30');

    await fireEvent.press(screen.getByText('Filtrar'));
    await fireEvent(await screen.findByLabelText('Enviados por mim'), 'valueChange', true);
    await fireEvent.press(screen.getByText('Aplicar'));
    await waitFor(() => expect(lastQuery().sender).toBe('mine'));
    expect(screen.getByText('31 envelopes')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Remover Enviados por mim'));
    expect(screen.queryByLabelText('Remover Enviados por mim')).toBeNull();

    const menus = chooseFromMenus('Nome: de A a Z');
    await fireEvent.press(screen.getByLabelText('Última alteração: mais recentes'));
    expect(menus[0].selected).toBe('Última alteração: mais recentes');
    await waitFor(() => expect(lastQuery()).toMatchObject({ sort: 'subject', dir: 'asc' }));
    const search = screen.getByLabelText('Pesquisar envelopes');
    await fireEvent.changeText(search, 'otávio');
    await fireEvent(search, 'submitEditing');
    await waitFor(() => expect(lastQuery().q).toBe('otávio'));
  });

  test('puxar a lista confere os envelopes no serviço; a falha dele vira aviso, sem a marca', async () => {
    await open({ 'POST /odsign/sync': { imported: 0, updated: 0, pages: 1 } });
    await screen.findByText('Contrato de honorários — Helena');
    const before = server.sent('GET /odsign/envelopes').length;
    const pull = () => screen.getByTestId('envelopes').props.refreshControl.props.onRefresh();
    await act(async () => pull());
    await waitFor(() => expect(server.sent('POST /odsign/sync')).toHaveLength(1));
    await waitFor(() => expect(server.sent('GET /odsign/envelopes').length).toBeGreaterThan(before));

    server.on({
      'POST /odsign/sync': new Refusal(
        502,
        'ODSIGN_UNAVAILABLE',
        'O ODSign não respondeu. Tente novamente em instantes.',
      ),
    });
    await act(async () => pull());
    expect(
      await screen.findByText('O serviço de assinaturas não respondeu. Tente novamente em instantes.'),
    ).toBeTruthy();
    expectNoProvider();
  });

  test('o menu segue a situação de cada um', async () => {
    await open({
      'GET /odsign/envelopes': pageOf([
        envelopeItem(),
        COMPLETED,
        DRAFT,
        envelopeItem({ id: 'e4', subject: 'Aditivo', status: 'correct', statusLabel: 'A corrigir' }),
        envelopeItem({ id: 'e5', subject: 'Distrato', status: 'declined', statusLabel: 'Recusado' }),
        { ...COMPLETED, id: 'e6', subject: 'Antigo', deletedAt: '2026-12-22T10:00:00.000Z' },
      ]),
    });
    const menus = chooseFromMenus();
    for (const name of [
      'Contrato de honorários — Helena',
      'Procuração assinada',
      'Declaração',
      'Aditivo',
      'Distrato',
      'Antigo',
    ])
      await menuOf(name);
    expect(optionsOf(menus)).toEqual([
      [
        'Abrir detalhes',
        'Reenviar',
        'Vincular contato ou processo',
        'Histórico',
        'Anular',
        'Anular e excluir',
      ],
      ['Abrir detalhes', 'Visualizar documento', 'Vincular contato ou processo', 'Histórico', 'Excluir'],
      ['Abrir detalhes', 'Enviar', 'Vincular contato ou processo', 'Histórico', 'Excluir'],
      ['Abrir detalhes', 'Vincular contato ou processo', 'Histórico', 'Anular', 'Anular e excluir'],
      ['Abrir detalhes', 'Vincular contato ou processo', 'Histórico', 'Excluir'],
      ['Abrir detalhes', 'Restaurar', 'Visualizar documento', 'Histórico'],
    ]);
  });

  test('em escritório só para consulta, o menu só abre', async () => {
    await open({}, { me: person({ tenant: { readOnly: true } }) });
    const menus = chooseFromMenus();
    for (const name of ['Contrato de honorários — Helena', 'Procuração assinada', 'Declaração'])
      await menuOf(name);
    expect(optionsOf(menus)).toEqual([
      ['Abrir detalhes', 'Histórico'],
      ['Abrir detalhes', 'Visualizar documento', 'Histórico'],
      ['Abrir detalhes', 'Histórico'],
    ]);
  });

  test('exclui com a pergunta e desfaz pelo aviso', async () => {
    await open({
      'DELETE /odsign/envelopes/e2': { ok: true, voided: false, notice: null },
      'POST /odsign/envelopes/e2/restore': COMPLETED,
    });
    chooseFromMenus('Excluir');
    const alert = answerAlert('Excluir');
    await menuOf('Procuração assinada');
    expect(await screen.findByText('Envelope excluído do Orvya.')).toBeTruthy();
    expect(alert.mock.lastCall?.[0]).toBe('Excluir o envelope concluído?');
    expect(alert.mock.lastCall?.[1]).toContain('O documento assinado continua em Documentos.');
    expect(alert.mock.lastCall?.[1]).not.toMatch(/odsign/i);
    // Fora de curso, sem motivo.
    expect(server.sent('DELETE /odsign/envelopes/e2')[0].body).toBeUndefined();
    await fireEvent.press(screen.getByText('Desfazer'));
    expect(await screen.findByText('Envelope restaurado.')).toBeTruthy();
  });

  test('com a conta parada, avisa e deixa só o que fica no Orvya', async () => {
    await open({ 'GET /odsign/connection': PAUSED });
    expect(await screen.findByText('Assinaturas pausadas')).toBeTruthy();
    const menus = chooseFromMenus();
    await menuOf('Contrato de honorários — Helena');
    await menuOf('Procuração assinada');
    await menuOf('Declaração');
    expect(optionsOf(menus)).toEqual([
      ['Abrir detalhes', 'Vincular contato ou processo', 'Histórico'],
      // A cópia guardada em Documentos ainda abre.
      ['Abrir detalhes', 'Visualizar documento', 'Vincular contato ou processo', 'Histórico', 'Excluir'],
      ['Abrir detalhes', 'Vincular contato ou processo', 'Histórico', 'Excluir'],
    ]);
    expectNoProvider();
  });

  test('sem ativação, explica sem botão, para quem administra também', async () => {
    await open({ 'GET /odsign/connection': { ...PAUSED, status: null, lastSyncAt: null } });
    expect(await screen.findByText('Assinatura digital não ativada')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /conectar|ativar/i })).toBeNull();
    expect(server.sent('GET /odsign/envelopes')).toHaveLength(0);
    expectNoProvider();
  });

  test('conta em preparação espera sem pedir nada', async () => {
    await open({
      'GET /odsign/connection': {
        ...PAUSED,
        status: null,
        lastSyncAt: null,
        provision: { status: 'PENDING' },
      },
    });
    expect(await screen.findByText('Preparando as assinaturas eletrônicas')).toBeTruthy();
  });

  test('sem a função no plano, o endereço explica e nada é pedido', async () => {
    await open({}, { me: person({ features: { odsign: false } }) });
    expect(await screen.findByText('Assinatura digital não disponível')).toBeTruthy();
    expect(server.requests.filter(({ path }) => path.startsWith('/odsign'))).toEqual([]);
  });

  test('vazia, diz de onde vêm os envelopes; com pesquisa, oferece limpar', async () => {
    await open({ 'GET /odsign/envelopes': pageOf([]) });
    expect(await screen.findByText('Nenhum envelope ainda')).toBeTruthy();
    const search = screen.getByLabelText('Pesquisar envelopes');
    await fireEvent.changeText(search, 'zzz');
    await fireEvent(search, 'submitEditing');
    expect(await screen.findByText('Nenhum envelope encontrado')).toBeTruthy();
    await fireEvent.press(screen.getByText('Limpar filtros'));
    expect(await screen.findByText('Nenhum envelope ainda')).toBeTruthy();
  });
});

describe('assinaturas de um contato', () => {
  const openPanel = (answers: Record<string, unknown> = {}, options = {}) =>
    openScreen(
      '/tela',
      { tela: () => <ContactSignaturesPanel contactId="c1" /> },
      { ...ANSWERS, ...answers },
      { others: ['assinaturas/[id]'], ...options },
    );

  test('lista os envelopes da pessoa, com o menu de cada um', async () => {
    await openPanel();
    expect(await screen.findByText('Contrato de honorários — Helena')).toBeTruthy();
    expect(lastQuery()).toEqual({ contactId: 'c1', period: 'all', limit: '30' });
    const menus = chooseFromMenus('Histórico');
    await menuOf('Procuração assinada');
    expect(menus[0].options).toContain('Visualizar documento');
    expect(screen).toHavePathname('/assinaturas/e2');
    expect(screen).toHaveSearchParams({ id: 'e2', secao: 'historico' });
  });

  test('vazio, com a conta parada e sem ativação, cada caso com o seu texto', async () => {
    await openPanel({ 'GET /odsign/envelopes': pageOf([]), 'GET /odsign/connection': PAUSED });
    expect(await screen.findByText('Nenhum envelope vinculado')).toBeTruthy();
    expect(await screen.findByText('Assinaturas pausadas')).toBeTruthy();
    server.on({ 'GET /odsign/connection': { ...PAUSED, status: null } });
  });

  test('sem ativação, orienta a falar com o administrador', async () => {
    await openPanel({
      'GET /odsign/envelopes': pageOf([]),
      'GET /odsign/connection': { ...PAUSED, status: null, lastSyncAt: null },
    });
    expect(await screen.findByText('Assinatura digital não ativada')).toBeTruthy();
    expectNoProvider();
  });
});

test('o prazo perto do fim usa o dia do escritório', async () => {
  const { expiresSoon } = jest.requireActual<typeof import('@/features/assinaturas/labels')>(
    '@/features/assinaturas/labels',
  );
  const today = todayIso();
  const at = (days: number) => `${addDaysIso(today, days)}T15:00:00.000Z`;
  const expiration = { enabled: true, afterDays: 30, warnDays: null };
  expect(expiresSoon({ expiresAt: at(3), expiration }, today)).toBe(true);
  expect(expiresSoon({ expiresAt: at(4), expiration }, today)).toBe(false);
  expect(expiresSoon({ expiresAt: at(4), expiration: { ...expiration, warnDays: 5 } }, today)).toBe(true);
  expect(expiresSoon({ expiresAt: null, expiration }, today)).toBe(false);
});
