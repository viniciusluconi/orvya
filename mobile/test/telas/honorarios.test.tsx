import { expense, feePage, honorary, NO_FEES, RECEIVED, SUCCESS, SUMMARY } from '../dados/cobrancas';
import { answerAlert, day, pick } from '../dados/financeiro';
import { chooseFromMenus, openedMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor, within } from '../telas';
import { ContactFeesPanel, MatterFeesSection } from '@/features/honorarios/FeesPanel';
import { FeesTab } from '@/features/honorarios/FeesTab';

const others = ['honorarios/novo', 'honorarios/[id]/index', 'honorarios/[id]/editar'];
const LISTS = {
  'GET /billing/summary': SUMMARY,
  'GET /honoraries': feePage([RECEIVED, honorary(), SUCCESS]),
  'GET /expenses': feePage([expense({ attachments: [{ id: 'x', index: 0, name: 'guia.pdf' }] })]),
};
const open = (kind: 'honoraries' | 'expenses', answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    '/aba',
    { aba: () => <FeesTab kind={kind} /> },
    { ...LISTS, ...answers },
    { others, ...options },
  );

const queries = (route: string) => server.sent(route).map(({ query }) => Object.fromEntries(query));
const READ_ONLY = { me: person({ tenant: { readOnly: true } }) };

afterEach(() => jest.restoreAllMocks());

describe('honorários', () => {
  test('mostra os totais e cada honorário com processo, cliente, vencimento, valor e situação', async () => {
    await open('honoraries');
    expect(
      await screen.findByLabelText(
        'Honorários iniciais, R$ 1.500,00, A faturar, Marina Duarte x Banco Lagoa Clara, Marina Duarte, Vencimento 10/01/2027',
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Total lançado (bruto): R$ 9.000,00')).toBeTruthy();
    expect(screen.getByLabelText('Total faturado / recebido (líquido): R$ 2.815,50')).toBeTruthy();
    expect(screen.getByLabelText('Total a faturar (líquido): R$ 4.577,25')).toBeTruthy();
    expect(screen.getByText('3 honorários')).toBeTruthy();
    // Antes do êxito não há valor nem vencimento: aparece o percentual.
    expect(
      screen.getByLabelText(/^Percentual sobre o acordo, 12,5% no êxito, Aguardando êxito/),
    ).toBeTruthy();
    const received = within(screen.getByLabelText(/^Contestação/));
    expect(received.getByText('Recebido R$ 2.815,50')).toBeTruthy();
    expect(received.getByText('Recebido')).toBeTruthy();
    expect(queries('GET /honoraries')).toEqual([{ limit: '30' }]);
    expect(server.missing).toEqual([]);
  });

  test('pesquisa e filtra pela situação, e o filtro aplicado sai pelo X', async () => {
    await open('honoraries');
    await fireEvent.changeText(await screen.findByLabelText('Pesquisar honorários'), 'inicial');
    await waitFor(() => expect(queries('GET /honoraries').at(-1)).toEqual({ q: 'inicial', limit: '30' }));
    await fireEvent.press(screen.getByLabelText('Filtrar'));
    await fireEvent.press(await screen.findByLabelText('Status'));
    await pick('Aguardando êxito');
    await fireEvent.press(screen.getByText('Aplicar'));
    await waitFor(() =>
      expect(queries('GET /honoraries').at(-1)).toEqual({
        q: 'inicial',
        status: 'PENDING_SUCCESS',
        limit: '30',
      }),
    );
    await fireEvent.press(screen.getByLabelText('Remover Status: Aguardando êxito'));
    expect(screen.queryByText('Status: Aguardando êxito')).toBeNull();
    expect(screen.getByText('3 honorários')).toBeTruthy();
  });

  test('segurar edita e exclui só o que não foi faturado', async () => {
    await open('honoraries', { 'DELETE /honoraries/h-1': undefined });
    const asked = answerAlert('Excluir');
    chooseFromMenus('Excluir');
    const billed = await screen.findByLabelText(/^Contestação/);
    expect(billed.props.accessibilityActions).toBeUndefined();
    await fireEvent(billed, 'longPress');
    expect(openedMenus).toEqual([]);
    await fireEvent(screen.getByLabelText(/^Honorários iniciais/), 'longPress');
    expect(openedMenus.map(({ options }) => options)).toEqual([['Editar', 'Excluir']]);
    expect(asked).toEqual(['Deseja excluir este honorário? Honorários iniciais']);
    expect(await screen.findByText('O honorário foi excluído.')).toBeTruthy();
    expect(server.sent('DELETE /honoraries/h-1')).toHaveLength(1);
    // A lista e os totais buscam de novo.
    await waitFor(() => expect(server.sent('GET /honoraries')).toHaveLength(2));
    expect(server.sent('GET /billing/summary')).toHaveLength(2);
  });

  test('a recusa ao excluir aparece no aviso', async () => {
    await open('honoraries', {
      'DELETE /honoraries/h-1': new Refusal(
        409,
        'HONORARY_BILLED',
        'Honorário faturado não pode ser excluído. Cancele a fatura antes.',
      ),
    });
    answerAlert('Excluir');
    await fireEvent(await screen.findByLabelText(/^Honorários iniciais/), 'accessibilityAction', {
      nativeEvent: { actionName: 'Excluir' },
    });
    expect(
      await screen.findByText('Honorário faturado não pode ser excluído. Cancele a fatura antes.'),
    ).toBeTruthy();
  });

  test('em escritório só para consulta, nada pode ser alterado', async () => {
    await open('honoraries', {}, READ_ONLY);
    const row = await screen.findByLabelText(/^Honorários iniciais/);
    expect(row.props.accessibilityActions).toBeUndefined();
    await fireEvent.press(row);
    expect(screen).toHavePathname('/honorarios/h-1');
    expect(screen).toHaveSearchParams({ id: 'h-1', tipo: 'honorario' });
  });

  test('sem nada lançado, convida a começar; sem poder criar, só explica', async () => {
    const empty = { 'GET /billing/summary': NO_FEES, 'GET /honoraries': feePage([]) };
    await open('honoraries', empty);
    expect(await screen.findByText('Aprimore sua gestão de honorários')).toBeTruthy();
    expect(screen.queryByLabelText('Pesquisar honorários')).toBeNull();
    await fireEvent.press(screen.getByText('Adicionar honorário'));
    expect(screen).toHavePathname('/honorarios/novo');
    expect(screen).toHaveSearchParams({ tipo: 'honorario' });
  });

  test('a pesquisa sem resultado fala dos filtros', async () => {
    await open('honoraries', { 'GET /honoraries': feePage([]) });
    expect(await screen.findByText('Nenhum honorário encontrado')).toBeTruthy();
    expect(screen.queryByText('Verifique os filtros selecionados.')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Pesquisar honorários'), 'nada');
    expect(await screen.findByText('Verifique os filtros selecionados.')).toBeTruthy();
  });

  test('quem não tem acesso vê a explicação, e nada é buscado', async () => {
    await open('honoraries', {}, { me: person({ features: { billing: false } }) });
    expect(await screen.findByText('Acesso restrito')).toBeTruthy();
    expect(server.sent('GET /honoraries')).toEqual([]);
  });

  test('uma falha mostra o motivo e tenta de novo', async () => {
    await open('honoraries', { 'GET /honoraries': new Refusal(422, 'ERRO', 'Consulta recusada.') });
    expect(await screen.findByText('Consulta recusada.')).toBeTruthy();
    server.on({ 'GET /honoraries': LISTS['GET /honoraries'] });
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Honorários iniciais')).toBeTruthy();
  });
});

describe('despesas', () => {
  test('separa despesas e adiantamentos, cada um com os próprios totais', async () => {
    await open('expenses');
    expect(await screen.findByText('20/12/2026 · 1 anexo')).toBeTruthy();
    expect(screen.getByLabelText('Total reembolsado: R$ 120,00')).toBeTruthy();
    expect(screen.getByLabelText('Total a reembolsar: R$ 80,50')).toBeTruthy();
    expect(queries('GET /expenses')).toEqual([{ kind: 'CLIENT_EXPENSE', limit: '30' }]);
    server.on({
      'GET /expenses': feePage([
        expense({ id: 'd-2', kind: 'ADVANCE', status: 'ADVANCED', description: 'Adiantamento de custas' }),
      ]),
    });
    await fireEvent.press(screen.getByRole('tab', { name: 'Adiantamentos' }));
    expect(await screen.findByText('Adiantamento de custas')).toBeTruthy();
    expect(screen.getByLabelText('Saldo: -R$ 100,50')).toBeTruthy();
    expect(queries('GET /expenses').at(-1)).toEqual({ kind: 'ADVANCE', limit: '30' });
    // Adiantamento tem uma situação só: não há o que filtrar.
    expect(screen.queryByLabelText('Filtrar')).toBeNull();
    answerAlert('Excluir');
    chooseFromMenus('Excluir');
    server.on({ 'DELETE /expenses/d-2': undefined });
    await fireEvent(screen.getByLabelText(/^Adiantamento de custas/), 'longPress');
    expect(await screen.findByText('O adiantamento foi excluído.')).toBeTruthy();
  });
});

const contact = { id: 'p-marina', label: 'Marina Duarte' };

describe('contato', () => {
  const openPanel = (kind: 'honoraries' | 'expenses', answers: Record<string, unknown>, options = {}) =>
    openScreen(
      '/contato',
      { contato: () => <ContactFeesPanel contact={contact} kind={kind} /> },
      { 'GET /billing/summary': SUMMARY, ...answers },
      { others, ...options },
    );

  test('honorários com os totais do cliente e "Adicionar" já ligado a ele', async () => {
    await openPanel('honoraries', {
      'GET /contacts/p-marina/related/honoraries': [
        {
          id: 'h-1',
          status: 'RECEIVED',
          dueDate: day('2026-11-05'),
          description: 'Contestação',
          value: '3000',
          receivedValue: '2815.5',
          matterTitle: 'Marina Duarte x Banco Lagoa Clara',
          responsibleName: 'Carla Mendes',
        },
      ],
    });
    expect(
      await screen.findByLabelText(
        'Contestação, R$ 3.000,00, Recebido R$ 2.815,50, Recebido, Marina Duarte x Banco Lagoa Clara, Responsável: Carla Mendes, Vencimento 05/11/2026',
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Total a faturar (líquido): R$ 4.577,25')).toBeTruthy();
    expect(queries('GET /billing/summary')).toEqual([{ clientId: 'p-marina' }]);
    await fireEvent.press(screen.getByText('Adicionar honorário'));
    expect(screen).toHavePathname('/honorarios/novo');
    expect(screen).toHaveSearchParams({
      tipo: 'honorario',
      contato: 'p-marina',
      contatoNome: 'Marina Duarte',
    });
    expect(server.missing).toEqual([]);
  });

  const fees = [
    {
      id: 'd-1',
      kind: 'CLIENT_EXPENSE',
      date: day('2026-12-01'),
      matterTitle: null,
      description: 'Perícia',
      status: 'BILLED',
      value: '200.5',
      billNumber: 12,
      clientBalance: '-100.50',
    },
    {
      id: 'd-2',
      kind: 'ADVANCE',
      date: day('2026-12-01'),
      matterTitle: null,
      description: 'Adiantamento',
      status: 'ADVANCED',
      value: '100',
      billNumber: null,
      clientBalance: '100.00',
    },
  ];

  test('despesas com a fatura e o saldo depois de cada uma', async () => {
    await openPanel('expenses', { 'GET /contacts/p-marina/related/expenses': fees }, READ_ONLY);
    expect(
      await screen.findByLabelText('Adiantamento, R$ 100,00, Saldo R$ 100,00, Adiantado, 01/12/2026'),
    ).toBeTruthy();
    expect(screen.queryByText('Perícia')).toBeNull();
    expect(screen.queryByText('Adicionar despesa')).toBeNull();
    await fireEvent.press(screen.getByRole('tab', { name: 'Despesas' }));
    await fireEvent.press(
      screen.getByLabelText('Perícia, R$ 200,50, Saldo -R$ 100,50, Faturada, 01/12/2026 · Fatura nº 12'),
    );
    expect(screen).toHavePathname('/honorarios/d-1');
    expect(screen).toHaveSearchParams({ id: 'd-1', tipo: 'despesa' });
  });

  test('sem adiantamento, abre nas despesas que o contato tem', async () => {
    await openPanel('expenses', { 'GET /contacts/p-marina/related/expenses': [fees[0]] });
    expect(await screen.findByText('Perícia')).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: 'Adiantamentos' }));
    expect(await screen.findByText('Nenhum adiantamento encontrado')).toBeTruthy();
  });
});

describe('processo', () => {
  const matter = { id: 'm-1', label: 'Marina Duarte x Banco Lagoa Clara' };
  const openSection = (answers: Record<string, unknown> = {}, options = {}) =>
    openScreen(
      '/processo',
      { processo: () => <MatterFeesSection matter={matter} client={contact} /> },
      { ...LISTS, ...answers },
      { others, ...options },
    );

  test('lista só o que é do processo, sem repetir o nome dele, e carrega mais ao pedir', async () => {
    await openSection({
      'GET /honoraries': ({ query }: { query: URLSearchParams }) =>
        query.get('cursor')
          ? feePage([SUCCESS], 2)
          : { items: [honorary()], total: 2, nextCursor: 'proxima' },
    });
    expect(
      await screen.findByLabelText(
        'Honorários iniciais, R$ 1.500,00, A faturar, Marina Duarte, Vencimento 10/01/2027',
      ),
    ).toBeTruthy();
    expect(queries('GET /honoraries')).toEqual([{ matterId: 'm-1', limit: '30' }]);
    await fireEvent.press(screen.getByText('Carregar mais'));
    expect(await screen.findByText('Percentual sobre o acordo')).toBeTruthy();
    expect(screen.queryByText('Carregar mais')).toBeNull();
    await fireEvent.press(screen.getByRole('tab', { name: 'Despesas' }));
    expect(await screen.findByText('Custas iniciais')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Adicionar despesa'));
    expect(screen).toHaveSearchParams({
      tipo: 'despesa',
      processo: 'm-1',
      processoNome: matter.label,
      contato: 'p-marina',
      contatoNome: 'Marina Duarte',
    });
  });

  test('sem lançamentos, sem acesso e só para consulta', async () => {
    await openSection({ 'GET /honoraries': feePage([]) }, READ_ONLY);
    expect(await screen.findByText('Nenhum lançamento encontrado')).toBeTruthy();
    expect(screen.queryByLabelText('Adicionar honorário')).toBeNull();
  });

  test('não aparece para quem não tem acesso a honorários', async () => {
    await openSection(
      {},
      { me: person({ membership: { canAccessFinancial: false, canAccessHonoraries: false } as never }) },
    );
    await waitFor(() => expect(screen.queryByText('Lançamentos do escritório')).toBeNull());
    expect(server.sent('GET /honoraries')).toEqual([]);
  });
});
