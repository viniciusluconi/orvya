import {
  analysis,
  answerAlert,
  answerMenu,
  ASSISTANT_ON,
  counts,
  MATTER,
  page,
  publication,
  searches,
  search,
} from '../dados/publicacoes';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import type { ServerRequest } from '../telas';
import { Text } from 'react-native';
import { PublicationsScreen } from '@/features/publicacoes/PublicationsScreen';
import { useReceivedBadge } from '@/features/publicacoes/queries';
import type { Me } from '@/lib/me';

const REPLY = publication();
const NOTICE = publication({
  id: 'pub-2',
  publishedAt: '2026-12-18T15:00:00.000Z',
  journal: 'DJE-RJ',
  communicationType: 'Edital',
  content: '<p>Edital de cita&ccedil;&atilde;o.</p><p>Ficam os interessados cientes.</p>',
  matter: MATTER,
  activitiesCount: 2,
});
const DISMISSED = publication({
  id: 'pub-3',
  status: 'REJECTED',
  treatedByName: 'Rafael Costa',
  treatedAt: '2026-12-22T13:05:00.000Z',
});

const ANSWERS = {
  'GET /publications': ({ query }: ServerRequest) =>
    query.get('status') === 'RECEIVED'
      ? page([REPLY, NOTICE], 2)
      : query.get('status') === 'REJECTED'
        ? page([DISMISSED])
        : page([]),
  'GET /publications/counts': ({ query }: ServerRequest) =>
    query.get('kind') === 'INTIMATION'
      ? counts(1)
      : query.get('kind') === 'ALL'
        ? counts(2, 0, 1)
        : counts(1),
  'GET /publication-searches': searches([search()]),
  'GET /captain/status': { available: false },
};

const open = (answers: Record<string, unknown> = {}, me?: Me) =>
  openScreen(
    '/publicacoes',
    { publicacoes: PublicationsScreen },
    { ...ANSWERS, ...answers },
    { me, others: ['publicacoes/[id]', 'publicacoes/[id]/atribuir', 'publicacoes/nomes'] },
  );

const lastList = () => server.sent('GET /publications').at(-1)!.query;
const press = (name: string | RegExp, index = 0) =>
  fireEvent.press(screen.getAllByRole('button', { name })[index]);
/** O servidor já não devolve a publicação tratada. */
const without = (...ids: string[]) =>
  server.on({
    'GET /publications': page([REPLY, NOTICE].filter(({ id }) => !ids.includes(id))),
  });

afterEach(() => jest.restoreAllMocks());

describe('lista', () => {
  test('mostra os dados de cada publicação, as contagens das abas, e abre com a lista de origem', async () => {
    await open();
    expect(await screen.findByText('21/12/2026')).toBeTruthy();
    expect(screen.getByText('TJSP')).toBeTruthy();
    expect(screen.getByText('1000123-64.2026.8.26.0100')).toBeTruthy();
    expect(screen.getByText(/^Intimação: fica a parte autora/)).toBeTruthy();
    expect(screen.getByText('Nenhum processo cadastrado com este número.')).toBeTruthy();
    // Vinculada: o processo inteiro. O tipo só aparece quando não é intimação, e o HTML vira texto.
    expect(
      screen.getByText('Ficha 0012 - 1000123-64.2026.8.26.0100 - Marina Prates x Banco Aurora S.A.'),
    ).toBeTruthy();
    expect(screen.getByText('Edital')).toBeTruthy();
    expect(screen.getByText('Edital de citação. Ficam os interessados cientes.')).toBeTruthy();
    expect(screen.getByText('2 atividades criadas')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Todas, 2' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Intimação, 1' })).toBeTruthy();

    // O cartão é lido como uma frase só, com o tratamento nas ações.
    const card = screen.getByRole('button', { name: /^Publicação de 21\/12\/2026, TJSP, processo 1000123/ });
    expect(card.props.accessibilityActions.map(({ label }: { label: string }) => label)).toEqual([
      'Concluir',
      'Dispensar',
      'Selecionar',
      'Não é do escritório',
    ]);
    await fireEvent.press(card);
    expect(screen).toHavePathname('/publicacoes/pub-1');
    expect(screen).toHaveSearchParams({ id: 'pub-1', situacao: 'RECEIVED' });
    expect(server.missing).toEqual([]);
  });

  test('o "…" fica fora da área que abre a publicação: o menu do iPhone não segura o toque de quem está em volta', async () => {
    await open();
    await screen.findByText('21/12/2026');
    const opens = (name: string | RegExp) => {
      let around = screen.getAllByRole('button', { name })[0].parent;
      while (around && !around.props.onClick) around = around.parent;
      return !!around;
    };
    expect(opens(/^Publicação de 21/)).toBe(true);
    expect(opens('Mais ações da publicação')).toBe(false);
  });

  test('sem nenhuma publicação no escritório, convida a cadastrar os nomes', async () => {
    await open({ 'GET /publications': page([]), 'GET /publications/counts': counts(0) });
    expect(await screen.findByText('Receba e trate as publicações do seu escritório')).toBeTruthy();
    expect(screen.queryByText('Filtrar')).toBeNull();
    await press('Configurar publicações', 1);
    expect(screen).toHavePathname('/publicacoes/nomes');
  });

  test('diz que está tudo tratado, e nas outras situações que não há nenhuma', async () => {
    await open({ 'GET /publications': page([]) });
    expect(await screen.findByText('Tudo tratado por aqui!')).toBeTruthy();
    await press('Situação: Recebidas');
    await fireEvent.press(await screen.findByText('Concluídas (0)'));
    expect(await screen.findByText('Nenhuma publicação concluída')).toBeTruthy();
  });

  test('falha ao carregar: explica e deixa tentar de novo', async () => {
    await open({ 'GET /publications': new Refusal(500, 'ERRO', 'Falha interna.') });
    expect(await screen.findByText('Falha interna.', {}, { timeout: 8000 })).toBeTruthy();
    server.on({ 'GET /publications': page([REPLY]) });
    await press('Tentar novamente');
    expect(await screen.findByText('21/12/2026')).toBeTruthy();
  }, 15000);

  test('sem internet, avisa e não inventa uma lista vazia', async () => {
    await open({
      'GET /publications': () => {
        throw new TypeError('Network request failed');
      },
    });
    expect(await screen.findByText('Você está sem conexão', {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByText('Tudo tratado por aqui!')).toBeNull();
  }, 15000);

  test('pede a próxima página ao chegar no fim', async () => {
    await open({
      'GET /publications': ({ query }: ServerRequest) =>
        query.get('cursor') ? page([NOTICE], 2) : page([REPLY], 2, 'pagina-2'),
    });
    await screen.findByText('21/12/2026');
    await fireEvent(screen.getByTestId('publicacoes'), 'endReached');
    expect(await screen.findByText('18/12/2026')).toBeTruthy();
    expect(lastList().get('cursor')).toBe('pagina-2');
    expect(lastList().get('limit')).toBe('30');
  });

  test('sem vagas para nomes, diz que nada chega sozinho, sem falar de plano', async () => {
    await open({ 'GET /publication-searches': searches([], 0) });
    expect(await screen.findByText('Seu escritório não recebe publicações automáticas.')).toBeTruthy();
    expect(screen.queryByText(/plano/i)).toBeNull();
  });
});

describe('acesso', () => {
  test('colaborador vê o motivo, e nenhum pedido sai', async () => {
    await open({}, person({ membership: { profile: 'COLLABORATOR' } }));
    expect(await screen.findByText('Você não tem acesso às publicações')).toBeTruthy();
    expect(screen.getByText('Publicações')).toBeTruthy();
    expect(server.requests).toEqual([]);
  });

  test('escritório sem a função vê que ela não está disponível', async () => {
    await open({}, person({ features: { publications: false } }));
    expect(await screen.findByText('Função não disponível')).toBeTruthy();
    expect(server.requests).toEqual([]);
  });

  test('só para consulta: lê e pesquisa, sem tratar nem selecionar', async () => {
    await open({}, person({ tenant: { readOnly: true } }));
    const card = await screen.findByRole('button', { name: /^Publicação de 21/ });
    expect(card.props.accessibilityActions).toEqual([]);
    for (const name of ['Concluir', 'Dispensar', 'Selecionar', 'Mais ações da publicação'])
      expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

test.each([
  ['com acesso, o selo da aba conta as recebidas', true, 'Selo: 99+', 1],
  ['sem acesso, não há selo nem pedido', false, 'Selo: nenhum', 0],
])('%s', async (_case, enabled, shown, requests) => {
  const Badge = () => <Text>{`Selo: ${useReceivedBadge(enabled) ?? 'nenhum'}`}</Text>;
  await openScreen('/', { index: Badge }, { 'GET /publications/counts': counts(120) });
  expect(await screen.findByText(shown)).toBeTruthy();
  await act(async () => undefined);
  expect(server.sent('GET /publications/counts')).toHaveLength(requests);
});

describe('tratamento', () => {
  test('concluir envia, tira o cartão da lista e atualiza as contagens', async () => {
    await open({ 'POST /publications/:id/complete': { ...REPLY, status: 'ASSIGNED' } });
    await screen.findByText('21/12/2026');
    without('pub-1');
    const before = server.sent('GET /publications/counts').length;
    await press('Concluir');
    expect(await screen.findByText('Publicação concluída com sucesso.')).toBeTruthy();
    expect(server.sent('POST /publications/pub-1/complete')[0].body).toEqual({});
    await waitFor(() => expect(screen.queryByText('21/12/2026')).toBeNull());
    expect(screen.getByText('18/12/2026')).toBeTruthy();
    await waitFor(() => expect(server.sent('GET /publications/counts').length).toBeGreaterThan(before));
  });

  test('dispensar pergunta antes; desistir não envia nada', async () => {
    await open({ 'POST /publications/:id/discard': { ...REPLY, status: 'REJECTED' } });
    await screen.findByText('21/12/2026');
    const asked = answerAlert('Cancelar');
    await press('Dispensar');
    expect(asked).toEqual(['Dispensar publicação? Ela ficará em Dispensadas e poderá ser restaurada.']);
    expect(server.sent('POST /publications/pub-1/discard')).toHaveLength(0);
    answerAlert('Dispensar');
    without('pub-1');
    await press('Dispensar');
    expect(await screen.findByText('Publicação dispensada com sucesso.')).toBeTruthy();
    expect(server.sent('POST /publications/pub-1/discard')).toHaveLength(1);
  });

  test('"não é do escritório" fica no menu, com a confirmação do que não tem volta', async () => {
    await open({ 'POST /publications/:id/exclude': { id: 'pub-1', excluded: true } });
    await screen.findByText('21/12/2026');
    const menus = answerMenu('Não é do escritório');
    const asked = answerAlert('Excluir do aplicativo');
    without('pub-1');
    await press('Mais ações da publicação');
    expect(await screen.findByText('Publicação excluída do aplicativo com sucesso.')).toBeTruthy();
    expect(menus).toEqual([['Selecionar', 'Não é do escritório']]);
    expect(asked[0]).toContain('não voltará nas próximas buscas. Esta ação não pode ser desfeita.');
    expect(server.sent('POST /publications/pub-1/exclude')).toHaveLength(1);
  });

  test('outra pessoa tratou antes: diz com as palavras do app e busca a lista de novo', async () => {
    await open({
      'POST /publications/:id/complete': new Refusal(
        409,
        'PUBLICATION_ALREADY_ASSIGNED',
        'Esta publicação já foi atribuída a um processo.',
      ),
    });
    await screen.findByText('21/12/2026');
    without('pub-1');
    await press('Concluir');
    expect(await screen.findByText('Esta publicação já foi concluída.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('21/12/2026')).toBeNull());
  });

  test('outra pessoa excluiu antes: avisa e tira o cartão, em vez de repetir o erro a cada toque', async () => {
    await open({
      'POST /publications/:id/complete': new Refusal(404, 'NOT_FOUND', 'Publicação não encontrada.'),
    });
    await screen.findByText('21/12/2026');
    without('pub-1');
    await press('Concluir');
    expect(await screen.findByText('Publicação não encontrada.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('21/12/2026')).toBeNull());
  });

  test('as dispensadas podem ser restauradas', async () => {
    await open({ 'POST /publications/:id/restore': { ...DISMISSED, status: 'RECEIVED' } });
    await screen.findByText('21/12/2026');
    await press('Situação: Recebidas');
    await fireEvent.press(await screen.findByText('Dispensadas (1)'));
    expect(await screen.findByText('Dispensada por Rafael Costa em 22/12/2026, 10:05')).toBeTruthy();
    expect(lastList().get('status')).toBe('REJECTED');
    expect(screen.queryByRole('button', { name: 'Concluir' })).toBeNull();
    server.on({ 'GET /publications': page([]) });
    await press('Restaurar');
    expect(await screen.findByText('Publicação restaurada com sucesso.')).toBeTruthy();
    expect(server.sent('POST /publications/pub-3/restore')).toHaveLength(1);
  });
});

describe('pesquisa e filtros', () => {
  test('a pesquisa, o período e a aba chegam ao servidor, e o período sai pela etiqueta', async () => {
    await open();
    await screen.findByText('21/12/2026');
    expect(Object.fromEntries(lastList())).toEqual({
      status: 'RECEIVED',
      kind: 'ALL',
      period: 'all',
      limit: '30',
    });
    const field = screen.getByLabelText('Pesquisar publicações');
    await fireEvent.changeText(field, 'réplica');
    await fireEvent(field, 'submitEditing');
    await waitFor(() => expect(lastList().get('q')).toBe('réplica'));

    await press('Filtrar');
    await fireEvent.press(await screen.findByRole('radio', { name: 'Últimos 30 dias' }));
    await press('Aplicar');
    await waitFor(() => expect(lastList().get('period')).toBe('30d'));
    expect(screen.getByText('Período: Últimos 30 dias')).toBeTruthy();

    await fireEvent.press(screen.getByRole('tab', { name: /^Intimação/ }));
    await waitFor(() => expect(lastList().get('kind')).toBe('INTIMATION'));
    expect(lastList().get('q')).toBe('réplica');

    await press('Remover Período: Últimos 30 dias');
    await waitFor(() => expect(lastList().get('period')).toBe('all'));
  });

  test('sem resultado com filtro, sugere conferir os filtros', async () => {
    await open({
      'GET /publications': ({ query }: ServerRequest) => (query.get('q') ? page([]) : page([REPLY])),
    });
    await screen.findByText('21/12/2026');
    const field = screen.getByLabelText('Pesquisar publicações');
    await fireEvent.changeText(field, 'inexistente');
    await fireEvent(field, 'submitEditing');
    expect(await screen.findByText('Nenhuma publicação encontrada')).toBeTruthy();
    expect(screen.getByText('Verifique os filtros selecionados.')).toBeTruthy();
  });
});

describe('seleção de várias', () => {
  const box = (name: RegExp) => screen.getByRole('checkbox', { name });

  test('marca, trata todas e as que falharam continuam marcadas', async () => {
    await open({
      'POST /publications/pub-1/complete': { ...REPLY, status: 'ASSIGNED' },
      'POST /publications/pub-2/complete': new Refusal(500, 'ERRO', 'Falha interna.'),
    });
    await screen.findByText('21/12/2026');
    await press('Selecionar');
    expect(screen.getByText('Selecionar', { exact: true })).toBeTruthy();
    await fireEvent.press(box(/^Publicação de 21/));
    await fireEvent.press(box(/^Publicação de 18/));
    expect(screen.getByText('2 selecionadas')).toBeTruthy();
    without('pub-1');
    await press('Concluir');
    expect(await screen.findByText('1 de 2 publicações concluídas. 1 não pôde ser alterada.')).toBeTruthy();
    expect(screen.getByText('Falha interna. As que falharam permanecem selecionadas.')).toBeTruthy();
    expect(await screen.findByText('1 selecionada')).toBeTruthy();
    expect(box(/^Publicação de 18/).props.accessibilityState).toMatchObject({ checked: true });

    server.on({ 'POST /publications/pub-2/complete': { ...NOTICE, status: 'ASSIGNED' } });
    without('pub-1', 'pub-2');
    await press('Concluir');
    expect(await screen.findByText('1 publicação concluída com sucesso.')).toBeTruthy();
    // Tudo tratado: a seleção se encerra sozinha.
    expect(await screen.findByText('Publicações')).toBeTruthy();
  });

  test('a que outra pessoa excluiu não continua marcada: ela já não está na lista para desmarcar', async () => {
    await open({
      'POST /publications/pub-1/complete': new Refusal(404, 'NOT_FOUND', 'Publicação não encontrada.'),
      'POST /publications/pub-2/complete': { ...NOTICE, status: 'ASSIGNED' },
    });
    await screen.findByText('21/12/2026');
    await press('Selecionar');
    await fireEvent.press(box(/^Publicação de 21/));
    await fireEvent.press(box(/^Publicação de 18/));
    without('pub-1', 'pub-2');
    await press('Concluir');
    expect(await screen.findByText('1 de 2 publicações concluídas. 1 não pôde ser alterada.')).toBeTruthy();
    expect(screen.getByText('Publicação não encontrada.')).toBeTruthy();
    expect(await screen.findByText('Publicações')).toBeTruthy();
    expect(screen.queryByText(/selecionada$/)).toBeNull();
  });

  test('seleciona todos os resultados, inclusive os que a lista ainda não baixou', async () => {
    await open({
      'GET /publications': ({ query }: ServerRequest) => {
        if (query.get('limit') !== '100') return page([REPLY], 3, 'x');
        return query.get('cursor') ? page([DISMISSED], 3) : page([REPLY, NOTICE], 3, 'y');
      },
      'POST /publications/:id/discard': REPLY,
    });
    await screen.findByText('21/12/2026');
    await press('Selecionar');
    await press('Selecionar todas as 3 publicações');
    expect(await screen.findByText('3 resultados selecionados.')).toBeTruthy();
    expect(screen.getByText('3 selecionadas')).toBeTruthy();
    const asked = answerAlert('Dispensar');
    await press('Dispensar');
    expect(asked).toEqual([
      'Dispensar 3 publicações? Elas ficarão em Dispensadas e poderão ser restauradas.',
    ]);
    expect(await screen.findByText('3 publicações dispensadas com sucesso.')).toBeTruthy();
    const sent = ['pub-1', 'pub-2', 'pub-3'].map(
      (id) => server.sent(`POST /publications/${id}/discard`).length,
    );
    expect(sent).toEqual([1, 1, 1]);
  });

  test('cancelar com o lote em andamento: o que falhou não traz a seleção de volta', async () => {
    let finish = () => {};
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await open({
      'POST /publications/pub-1/complete': async () => {
        await waiting;
        return new Refusal(500, 'ERRO', 'Falha interna.');
      },
    });
    await screen.findByText('21/12/2026');
    await press('Selecionar');
    await fireEvent.press(box(/^Publicação de 21/));
    await press('Concluir');
    expect(await screen.findByText('Concluindo 1 publicação…')).toBeTruthy();
    await press('Cancelar');
    finish();
    expect(await screen.findByText('A publicação não foi alterada.')).toBeTruthy();
    expect(screen.getByText('Publicações')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  test('mudar de aba ou cancelar encerra a seleção', async () => {
    await open();
    await screen.findByText('21/12/2026');
    await press('Selecionar');
    await press('Cancelar');
    expect(screen.getByText('Publicações')).toBeTruthy();
    await press('Selecionar');
    await fireEvent.press(screen.getByRole('tab', { name: /^Publicação/ }));
    expect(screen.getByText('Publicações')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('leitura do Assistente', () => {
  const { summary, actDescription } = analysis().result;
  const read = {
    'GET /captain/status': ASSISTANT_ON,
    'GET /captain/publications/triage': {
      items: {
        'pub-1': {
          actLabel: 'Intimação',
          actDescription,
          summary,
          deadline: { title: 'Réplica à contestação', dueDate: '2027-02-12' },
        },
      },
    },
  };

  test('mostra o resumo com o prazo e abre o formulário com ele preenchido', async () => {
    await open(read);
    expect(await screen.findByText('Intimação para réplica')).toBeTruthy();
    expect(screen.getByText('12/02/2027')).toBeTruthy();
    expect(screen.getByText(` — ${summary}`)).toBeTruthy();
    expect(server.sent('GET /captain/publications/triage')[0].query.get('ids')).toBe('pub-1,pub-2');
    await press('Atividade sugerida');
    expect(screen).toHavePathname('/publicacoes/pub-1/atribuir');
    expect(screen).toHaveSearchParams({
      id: 'pub-1',
      origem: 'lista',
      titulo: 'Réplica à contestação',
      data: '2027-02-12',
    });
  });

  test('puxar para atualizar renova a lista, as contagens e as leituras', async () => {
    await open(read);
    await screen.findByText('Intimação para réplica');
    const asked = ['GET /publications', 'GET /publications/counts', 'GET /captain/publications/triage'];
    const before = asked.map((route) => server.sent(route).length);
    await act(() => screen.getByTestId('publicacoes').props.refreshControl.props.onRefresh());
    const after = asked.map((route) => server.sent(route).length);
    expect(after.map((count, index) => count - before[index])).toEqual([1, 3, 1]);
  });

  test('com prazo sugerido em alguma das marcadas, concluir várias também pergunta', async () => {
    await open({ ...read, 'POST /publications/:id/complete': { ...REPLY, status: 'ASSIGNED' } });
    await screen.findByText('Intimação para réplica');
    await press('Selecionar');
    await fireEvent.press(screen.getByRole('checkbox', { name: /^Publicação de 18/ }));
    const asked = answerAlert('Voltar');
    await fireEvent.press(screen.getByRole('checkbox', { name: /^Publicação de 21/ }));
    await press('Concluir');
    expect(asked).toEqual([
      'Concluir sem criar atividades? O texto de ao menos 1 das 2 publicações indica prazo. Concluir agora não cria nenhuma atividade na agenda.',
    ]);
    expect(server.sent('POST /publications/pub-1/complete')).toHaveLength(0);
    expect(server.sent('POST /publications/pub-2/complete')).toHaveLength(0);
    // Dispensar tem a pergunta dele, sem falar do prazo.
    await press('Dispensar');
    expect(asked[1]).toMatch(/^Dispensar 2 publicações\?/);
  });

  test('com prazo sugerido, concluir direto pergunta antes', async () => {
    await open({ ...read, 'POST /publications/:id/complete': { ...REPLY, status: 'ASSIGNED' } });
    await screen.findByText('Intimação para réplica');
    const asked = answerAlert('Voltar');
    await press('Concluir');
    expect(asked).toEqual([
      'Concluir sem criar atividades? O texto indica um prazo (vence em 12/02/2027). Concluir agora não cria nenhuma atividade na agenda.',
    ]);
    expect(server.sent('POST /publications/pub-1/complete')).toHaveLength(0);
  });
});
