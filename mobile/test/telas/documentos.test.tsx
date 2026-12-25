import { Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { DocumentsScreen } from '@/features/documentos/DocumentsScreen';
import { openFile, shareFile } from '@/lib/files';
import { documentItem, LINK, MEMBERS, pageOf, STANDARD } from '../dados/documentos';
import { answerAlert } from '../dados/processos';
import { chooseFromMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  openFile: jest.fn(async () => undefined),
  shareFile: jest.fn(async () => undefined),
}));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));

const ANSWERS = {
  'GET /documents': pageOf([documentItem(), LINK, STANDARD]),
  'GET /lookups/members': MEMBERS,
};

const open = (answers: Record<string, unknown> = {}, options = {}, url = '/documentos') =>
  openScreen(
    url,
    { _layout: Stack, documentos: DocumentsScreen },
    { ...ANSWERS, ...answers },
    { others: ['documentos/novo', 'documentos/[id]/editar'], ...options },
  );

const row = (name: string) => screen.findByLabelText(new RegExp(`^${name}, `));
const menuOf = async (name: string) => fireEvent.press(await screen.findByLabelText(`Mais ações de ${name}`));
const lastQuery = () => server.sent('GET /documents').at(-1)!.query;

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('lista de documentos', () => {
  test('mostra arquivo, link e documento padrão com o apoio certo, e abre cada um do seu jeito', async () => {
    await open();
    expect(await screen.findByText('Petição inicial – ação.pdf · 245 KB')).toBeTruthy();
    expect(screen.getByText('https://exemplo.com.br/provas')).toBeTruthy();
    expect(screen.getByText('Modelo: Procuração')).toBeTruthy();
    // O processo, o atendimento ou, na falta deles, a pessoa.
    expect(screen.getByText('Helena Prates x Banco Horizonte')).toBeTruthy();
    expect(screen.getByText('Revisão de contrato')).toBeTruthy();
    expect(screen.getAllByText('Helena Prates')).toHaveLength(1);
    expect(await screen.findAllByText('Rafael Costa · 21/12/2026')).toHaveLength(3);

    await fireEvent.press(await row('Petição inicial'));
    expect(openFile).toHaveBeenLastCalledWith({
      path: '/documents/d1/download',
      name: 'Petição inicial – ação.pdf',
      title: 'Petição inicial',
    });
    await fireEvent.press(await row('Procuração — Helena Prates'));
    expect(openFile).toHaveBeenLastCalledWith({
      path: '/documents/d3/export',
      query: { format: 'pdf' },
      name: 'Procuração — Helena Prates.pdf',
      title: 'Procuração — Helena Prates',
    });
    // O endereço do link abre direto: pelo servidor, o pedido iria com a sessão para outro site.
    await fireEvent.press(await row('Pasta de provas'));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://exemplo.com.br/provas');
    expect(openFile).toHaveBeenCalledTimes(2);
    expect(server.missing).toEqual([]);
  });

  test('a linha é lida numa frase só, com o que o ícone do olho diz', async () => {
    await open({ 'GET /documents': pageOf([documentItem({ shareWithClient: true })]) });
    expect(
      await screen.findByLabelText(
        'Petição inicial, Arquivo, Petição inicial – ação.pdf · 245 KB, Helena Prates x Banco Horizonte, responsável Rafael Costa, última edição 21/12/2026, visível para o cliente',
      ),
    ).toBeTruthy();
  });

  test('o menu baixa, edita e exclui, cada um com o pedido certo', async () => {
    await open({ 'DELETE /documents/d1': undefined });
    const menus = chooseFromMenus('Baixar', 'Excluir', 'Editar');
    await menuOf('Petição inicial');
    expect(menus[0].options).toEqual(['Abrir', 'Baixar', 'Editar', 'Compartilhar com clientes', 'Excluir']);
    expect(menus[0].destructive).toEqual(['Excluir']);
    await waitFor(() =>
      expect(shareFile).toHaveBeenCalledWith(expect.objectContaining({ path: '/documents/d1/download' })),
    );

    const alert = answerAlert('Excluir');
    await menuOf('Petição inicial');
    expect(await screen.findByText('O documento foi excluído.')).toBeTruthy();
    expect(alert.mock.lastCall?.slice(0, 2)).toEqual(['Deseja excluir este documento?', 'Petição inicial']);
    expect(server.sent('DELETE /documents/d1')).toHaveLength(1);

    await menuOf('Petição inicial');
    expect(screen).toHavePathname('/documentos/d1/editar');
  });

  test('desistir da exclusão não envia nada', async () => {
    await open();
    chooseFromMenus('Excluir');
    answerAlert('Cancelar');
    await menuOf('Petição inicial');
    expect(server.sent('DELETE /documents/d1')).toHaveLength(0);
  });

  test('mostra e esconde do cliente, com a pergunta antes de mostrar', async () => {
    await open({
      'GET /documents': pageOf([
        documentItem(),
        documentItem({ id: 'd9', description: 'Laudo', shareWithClient: true }),
      ]),
      'PUT /documents/d1': documentItem({ shareWithClient: true }),
      'PUT /documents/d9': documentItem({ id: 'd9' }),
    });
    chooseFromMenus('Compartilhar com clientes', 'Ocultar dos clientes');
    answerAlert('Compartilhar');
    await menuOf('Petição inicial');
    expect(await screen.findByText('1 documento compartilhado com sucesso.')).toBeTruthy();
    expect(server.sent('PUT /documents/d1')[0].body).toEqual({ shareWithClient: true });
    await menuOf('Laudo');
    expect(await screen.findByText('1 documento ocultado com sucesso.')).toBeTruthy();
    expect(server.sent('PUT /documents/d9')[0].body).toEqual({ shareWithClient: false });
  });

  test('sem processo nem pessoa, a pergunta avisa que o cliente ainda não vê', async () => {
    await open({
      'GET /documents': pageOf([
        documentItem({ matterId: null, matter: null, contactId: null, contact: null }),
      ]),
    });
    chooseFromMenus('Compartilhar com clientes');
    const alert = answerAlert('Cancelar');
    await menuOf('Petição inicial');
    expect(alert.mock.lastCall?.[1]).toContain('ainda não tem processo nem pessoa');
  });

  test('sem o Portal do Cliente, o menu não fala dele', async () => {
    await open({}, { me: person({ features: { customerPortal: false } }) });
    const menus = chooseFromMenus();
    await menuOf('Petição inicial');
    expect(menus[0].options).toEqual(['Abrir', 'Baixar', 'Editar', 'Excluir']);
  });

  test('quem não pode alterar só abre e baixa', async () => {
    await open({ 'GET /documents': pageOf([documentItem({ canEdit: false }), { ...LINK, canEdit: false }]) });
    const menus = chooseFromMenus();
    await menuOf('Petição inicial');
    await menuOf('Pasta de provas');
    expect(menus.map(({ options }) => options)).toEqual([['Abrir', 'Baixar'], ['Abrir link']]);
    // O VoiceOver encontra as mesmas na própria linha.
    const actions = (await row('Petição inicial')).props.accessibilityActions as { name: string }[];
    expect(actions.map(({ name }) => name)).toEqual(['Abrir', 'Baixar']);
  });

  test('em escritório só para consulta, nada altera nem adiciona', async () => {
    await open({}, { me: person({ tenant: { readOnly: true } }) });
    const menus = chooseFromMenus();
    await menuOf('Petição inicial');
    expect(menus[0].options).toEqual(['Abrir', 'Baixar']);
    expect(screen.queryByLabelText('Novo documento')).toBeNull();
  });

  test('a recusa do servidor vira aviso, e o documento com pendências abre a lista delas', async () => {
    await open({
      'DELETE /documents/d1': new Refusal(403, 'FORBIDDEN', 'Você não tem permissão para esta ação.'),
    });
    chooseFromMenus('Excluir');
    const alert = answerAlert('Excluir');
    await menuOf('Petição inicial');
    expect(await screen.findByText('Você não tem permissão para esta ação.')).toBeTruthy();

    const { ApiError } = jest.requireActual<typeof import('@/lib/errors')>('@/lib/errors');
    alert.mockImplementation(() => undefined);
    jest
      .mocked(openFile)
      .mockRejectedValueOnce(
        new ApiError(
          422,
          'DOCUMENT_NOT_CLEAN',
          'O documento tem pendências.\n• Campo por preencher: [valor]',
        ),
      );
    await fireEvent.press(await row('Petição inicial'));
    await waitFor(() =>
      expect(alert).toHaveBeenLastCalledWith(
        'Documento com pendências',
        'O documento tem pendências.\n• Campo por preencher: [valor]',
        [{ text: 'Entendi' }],
      ),
    );
  });

  test('pesquisa, ordena e pede a próxima página com o cursor como veio', async () => {
    await open({
      'GET /documents': ({ query }: { query: URLSearchParams }) =>
        query.get('cursor')
          ? pageOf([LINK], { total: 31 })
          : pageOf([documentItem()], { nextCursor: 'eyJvIjozMH0', total: 31 }),
    });
    await row('Petição inicial');
    expect(Object.fromEntries(lastQuery())).toEqual({ sort: 'UPDATED_DESC', limit: '30' });

    await fireEvent(screen.getByTestId('documentos'), 'endReached');
    expect(await row('Pasta de provas')).toBeTruthy();
    expect(lastQuery().get('cursor')).toBe('eyJvIjozMH0');

    const menus = chooseFromMenus('Última edição: mais antigos');
    await fireEvent.press(screen.getByLabelText('Última edição: mais recentes'));
    expect(menus[0]).toMatchObject({
      options: ['Última edição: mais recentes', 'Última edição: mais antigos'],
      selected: 'Última edição: mais recentes',
    });
    await waitFor(() => expect(lastQuery().get('sort')).toBe('UPDATED_ASC'));

    const search = screen.getByLabelText('Pesquisar documentos');
    await fireEvent.changeText(search, ' laudo ');
    await fireEvent(search, 'submitEditing');
    await waitFor(() => expect(lastQuery().get('q')).toBe('laudo'));
  });

  test('os filtros vão com os nomes da API e saem pelas etiquetas', async () => {
    await open({
      'GET /suggest': ({ query }: { query: URLSearchParams }) =>
        query.get('type') === 'contact'
          ? [{ id: 'c1', label: 'Helena Prates' }]
          : [{ id: 'a1', label: 'Revisão de contrato', kind: 'CONSULTATION' }],
    });
    await row('Petição inicial');
    await fireEvent.press(screen.getByText('Filtrar'));
    chooseFromMenus('Documento padrão', 'Rafael Costa');
    await fireEvent.press(await screen.findByLabelText('Tipo'));
    await fireEvent.press(screen.getByLabelText('Responsável'));
    await fireEvent.press(screen.getByLabelText('Cliente'));
    await fireEvent.press(await screen.findByLabelText('Helena Prates'));
    await fireEvent.press(screen.getByLabelText('Processo ou atendimento'));
    await fireEvent.press(await screen.findByLabelText('Revisão de contrato'));
    // Nada muda na lista até "Aplicar".
    expect(lastQuery().has('kind')).toBe(false);
    await fireEvent.press(screen.getByText('Aplicar'));
    await waitFor(() =>
      expect(Object.fromEntries(lastQuery())).toEqual({
        sort: 'UPDATED_DESC',
        kind: 'STANDARD',
        responsibleId: 'u-rafael',
        contactId: 'c1',
        consultationId: 'a1',
        limit: '30',
      }),
    );
    expect(screen.getByText('Atendimento: Revisão de contrato')).toBeTruthy();
    expect(screen.getByLabelText('Filtrar (4)')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Remover Tipo: Documento padrão'));
    await waitFor(() => expect(lastQuery().has('kind')).toBe(false));
  });

  test('dá para achar os documentos de quem já saiu do escritório', async () => {
    await open();
    await row('Petição inicial');
    await fireEvent.press(screen.getByText('Filtrar'));
    chooseFromMenus('Júlia Reis');
    await fireEvent.press(await screen.findByLabelText('Responsável'));
    await fireEvent.press(screen.getByText('Aplicar'));
    await waitFor(() => expect(lastQuery().get('responsibleId')).toBe('u-antiga'));
    expect(screen.getByText('Responsável: Júlia Reis')).toBeTruthy();
  });

  test('aberta a partir de um processo, já vem filtrada por ele', async () => {
    await open({}, {}, '/documentos?processo=p1&processoNome=Helena%20Prates%20x%20Banco%20Horizonte');
    expect(await screen.findByText('Processo: Helena Prates x Banco Horizonte')).toBeTruthy();
    expect(lastQuery().get('matterId')).toBe('p1');
  });

  test('vazia, convida a adicionar; com filtro, a limpar', async () => {
    await open({ 'GET /documents': pageOf([]) });
    expect(await screen.findByText('Crie, padronize e gerencie seus documentos')).toBeTruthy();
    // Sem documentos não há o que pesquisar.
    expect(screen.queryByLabelText('Pesquisar documentos')).toBeNull();
    const [add] = screen.getAllByLabelText('Novo documento').slice(-1);
    await fireEvent.press(add);
    expect(screen).toHavePathname('/documentos/novo');
  });

  test('sem resultado, "Limpar filtros" volta à lista inteira', async () => {
    await open(
      {
        'GET /documents': ({ query }: { query: URLSearchParams }) =>
          pageOf(query.has('contactId') ? [] : [LINK]),
      },
      {},
      '/documentos?contato=c1&contatoNome=Helena',
    );
    expect(await screen.findByText('Nenhum documento encontrado')).toBeTruthy();
    await fireEvent.press(screen.getByText('Limpar filtros'));
    expect(await row('Pasta de provas')).toBeTruthy();
  });

  test('sem internet, explica e tenta de novo', async () => {
    await open({ 'GET /documents': () => Promise.reject(new TypeError('Network request failed')) });
    expect(await screen.findByText('Você está sem conexão', {}, { timeout: 8000 })).toBeTruthy();
    server.on({ 'GET /documents': pageOf([documentItem()]) });
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await row('Petição inicial')).toBeTruthy();
  }, 15_000);

  test('o "+" abre a tela de adicionar', async () => {
    await open();
    await row('Petição inicial');
    await fireEvent.press(screen.getByLabelText('Novo documento'));
    expect(screen).toHavePathname('/documentos/novo');
  });
});
