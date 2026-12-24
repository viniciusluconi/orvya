import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { Alert } from 'react-native';
import { chooseFromMenus, openedMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor, within } from '../telas';
import {
  ACCOUNTS,
  answerAlert,
  CHARGE,
  entry,
  freezeToday,
  LISTS,
  page,
  RENT,
  SETTLED,
  TRANSFER,
} from '../dados/financeiro';
import { FinancialScreen } from '@/features/financeiro/FinancialScreen';

const ITEMS = [SETTLED, RENT, entry(), TRANSFER];

const open = (answers: Record<string, unknown> = {}, options = {}, url = '/financeiro') =>
  openScreen(
    url,
    { _layout: Stack as ComponentType, financeiro: FinancialScreen },
    {
      ...LISTS,
      'GET /financial/entries': page(ITEMS),
      'GET /financial/entries/l-1': entry(),
      'GET /financial/entries/l-3': RENT,
      ...answers,
    },
    {
      others: [
        'financeiro/lancamentos/[id]',
        'financeiro/lancamentos/[id]/editar',
        'financeiro/lancamentos/novo',
        'honorarios/novo',
      ],
      ...options,
    },
  );

const lastQuery = () => Object.fromEntries(server.sent('GET /financial/entries').at(-1)!.query);
const DECEMBER = { from: '2026-12-01', to: '2026-12-31', limit: '30' };

beforeEach(freezeToday);
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('lista do mês', () => {
  test('mostra os lançamentos por dia, com valor, contato, categoria e situação', async () => {
    await open();
    expect(await screen.findByText('Honorários de dezembro')).toBeTruthy();
    expect(screen.getByText('Dezembro de 2026')).toBeTruthy();
    expect(screen.getByText('05/12/2026')).toBeTruthy();
    expect(screen.getByText('Hoje, 22/12/2026')).toBeTruthy();
    // Entrada sem sinal; saída com o sinal de menos.
    const income = within(screen.getByLabelText(/^Honorários de dezembro/));
    expect(income.getByText('R$ 1.500,00')).toBeTruthy();
    expect(income.getByText('Marina Duarte')).toBeTruthy();
    expect(income.getByText('Honorários · Caixa do escritório')).toBeTruthy();
    expect(income.getByText('A receber')).toBeTruthy();
    const rent = within(screen.getByLabelText(/^Aluguel do escritório/));
    expect(rent.getByText('− R$ 2.500,00')).toBeTruthy();
    expect(rent.getByText('Vencida')).toBeTruthy();
    expect(screen.getByText('Recebida em 07/12/2026')).toBeTruthy();
    expect(screen.getByText('Honorários · Cível · Doc. NF 88 · Caixa do escritório')).toBeTruthy();
    expect(screen.getByText('Transferência · Caixa do escritório')).toBeTruthy();
    // A linha é lida como uma frase só.
    expect(
      screen.getByLabelText(
        'Aluguel do escritório, lançamento mensal, Imobiliária Central, saída de R$ 2.500,00, Vencida, vencimento 05/12/2026, Aluguel, Caixa do escritório',
      ),
    ).toBeTruthy();
    expect(lastQuery()).toEqual(DECEMBER);
    expect(server.missing).toEqual([]);
  });

  test('os totais somam as contas ativas e usam os números do servidor', async () => {
    await open();
    // 1500.00 + (-200.10) e 1900.10 + (-100).
    expect(await screen.findByLabelText('Saldo de 2 contas: R$ 1.299,90, R$ 1.800,10 previsto')).toBeTruthy();
    expect(screen.getByLabelText('Realizado: R$ 320,50, 1 lançamento')).toBeTruthy();
    expect(screen.getByLabelText('A receber: R$ 1.500,00, 1 lançamento')).toBeTruthy();
    expect(screen.getByLabelText('A pagar: R$ 2.500,00, 1 lançamento')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^Saldo de 2 contas/));
    expect(await screen.findByText('Banco Exemplo')).toBeTruthy();
    expect(screen).toHaveSearchParams({ aba: 'contas' });
  });

  test('sem o saldo, os outros totais continuam e o toque busca de novo', async () => {
    await open({ 'GET /financial/accounts': new Refusal(403, 'FORBIDDEN', 'Sem permissão.') });
    const balance = await screen.findByLabelText(/^Saldo: —, Não foi possível carregar/);
    expect(screen.getByLabelText('Realizado: R$ 320,50, 1 lançamento')).toBeTruthy();
    server.on({ 'GET /financial/accounts': ACCOUNTS });
    await fireEvent.press(balance);
    expect(await screen.findByLabelText(/^Saldo de 2 contas: R\$ 1.299,90/)).toBeTruthy();
  });

  test('a tarifa de cobrança não mostra o nome do serviço nem o número interno', async () => {
    await open({
      'GET /financial/entries': page([
        entry({
          direction: 'OUT',
          description: 'Tarifa Asaas — Honorários de novembro',
          documentNumber: 'asaas-fee:pay_1',
          counterpart: null,
        }),
        entry({ id: 'l-8', ...CHARGE, chargeStatus: 'CHARGEBACK_REQUESTED' }),
      ]),
    });
    expect(await screen.findByText('Tarifa bancária — Honorários de novembro')).toBeTruthy();
    expect(screen.getByText('Boleto: Contestada pelo cliente')).toBeTruthy();
    expect(screen.queryByText(/asaas/i)).toBeNull();
  });

  test('troca de mês pelas setas e pela escolha do mês', async () => {
    await open();
    await screen.findByText('Honorários de dezembro');
    await fireEvent.press(screen.getByLabelText('Próximo mês'));
    await waitFor(() => expect(lastQuery()).toMatchObject({ from: '2027-01-01', to: '2027-01-31' }));
    await fireEvent.press(screen.getByLabelText('Janeiro de 2027'));
    await fireEvent.press(await screen.findByText('Mês atual'));
    expect(await screen.findByText('Dezembro de 2026')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Mês anterior'));
    await waitFor(() => expect(lastQuery()).toMatchObject({ from: '2026-11-01', to: '2026-11-30' }));
  });

  test('pesquisa e filtra no servidor, e cada filtro sai pela etiqueta', async () => {
    await open();
    await screen.findByText('Honorários de dezembro');
    await fireEvent.changeText(screen.getByLabelText('Pesquisar lançamentos'), 'marina');
    await fireEvent(screen.getByLabelText('Pesquisar lançamentos'), 'submitEditing');
    await waitFor(() => expect(lastQuery()).toEqual({ ...DECEMBER, q: 'marina' }));

    await fireEvent.press(screen.getByLabelText('Filtrar'));
    await fireEvent.press(await screen.findByLabelText('Categoria'));
    await fireEvent.press(await screen.findByText('Impostos › IRRF'));
    await fireEvent.press(screen.getByLabelText('Situação'));
    await fireEvent.press(await screen.findByText('Vencidas'));
    await fireEvent.press(screen.getByText('Aplicar'));
    await waitFor(() =>
      expect(lastQuery()).toEqual({ ...DECEMBER, q: 'marina', categoryId: 'k-irrf', status: 'overdue' }),
    );
    expect(screen.getByLabelText('Filtrar (2)')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Remover Categoria: Impostos › IRRF'));
    await waitFor(() => expect(lastQuery()).toEqual({ ...DECEMBER, q: 'marina', status: 'overdue' }));
  });

  test('com uma conta no filtro, o saldo é só dela', async () => {
    await open();
    await screen.findByText('Honorários de dezembro');
    await fireEvent.press(screen.getByLabelText('Filtrar'));
    await fireEvent.press(await screen.findByLabelText('Conta'));
    await fireEvent.press(await screen.findByText('Banco Exemplo'));
    await fireEvent.press(screen.getByText('Aplicar'));
    expect(await screen.findByLabelText('Saldo de 1 conta: -R$ 200,10, -R$ 100,00 previsto')).toBeTruthy();
    expect(lastQuery()).toEqual({ ...DECEMBER, accountId: 'a-banco' });
  });

  test('busca a página seguinte ao chegar no fim', async () => {
    await open({
      'GET /financial/entries': ({ query }: { query: URLSearchParams }) =>
        query.get('cursor')
          ? page([entry({ id: 'l-50', description: 'Último da lista' })])
          : page(ITEMS, { nextCursor: 'mais', total: 5 }),
    });
    await screen.findByText('Honorários de dezembro');
    await fireEvent(screen.getByTestId('lancamentos'), 'endReached');
    expect(await screen.findByText('Último da lista')).toBeTruthy();
    expect(lastQuery()).toEqual({ ...DECEMBER, cursor: 'mais' });
  });
});

describe('vazio e falhas', () => {
  const NONE = page([], {
    totals: {
      settledBalance: '0.00',
      inPending: '0.00',
      outPending: '0.00',
      settledCount: 0,
      inPendingCount: 0,
      outPendingCount: 0,
    },
  });
  /** O escritório tem lançamentos, mas não no mês. */
  const onlyThisMonth = ({ query }: { query: URLSearchParams }) =>
    query.has('from') ? NONE : page([entry()]);

  test('mês sem lançamentos', async () => {
    await open({ 'GET /financial/entries': onlyThisMonth });
    expect(await screen.findByText('Nenhum lançamento encontrado')).toBeTruthy();
    expect(screen.getByText('Não há lançamentos com vencimento neste mês.')).toBeTruthy();
  });

  test('escritório que ainda não usou o financeiro é convidado a começar', async () => {
    chooseFromMenus('Saída');
    await open({ 'GET /financial/entries': NONE });
    expect(await screen.findByText('Organize o financeiro do escritório')).toBeTruthy();
    expect(screen.queryByLabelText('Pesquisar lançamentos')).toBeNull();
    await fireEvent.press(screen.getByText('Adicionar lançamento'));
    expect(openedMenus.map(({ options }) => options)).toEqual([
      ['Honorário', 'Outras Entradas', 'Saída', 'Transferência'],
    ]);
    expect(screen).toHavePathname('/financeiro/lancamentos/novo');
    expect(screen).toHaveSearchParams({ tipo: 'saida' });
  });

  test('falha do servidor: mostra o motivo e tenta de novo', async () => {
    await open({ 'GET /financial/entries': new Refusal(422, 'ERRO', 'Período inválido.') });
    expect(await screen.findByText('Período inválido.')).toBeTruthy();
    server.on({ 'GET /financial/entries': page(ITEMS) });
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Honorários de dezembro')).toBeTruthy();
  });
});

describe('ações na linha', () => {
  const hold = (label: RegExp) => fireEvent(screen.getByLabelText(label), 'longPress');

  test('segurar oferece só o que o servidor aceita em cada lançamento', async () => {
    chooseFromMenus();
    await open({
      'GET /financial/entries': page([
        ...ITEMS,
        entry({ id: 'l-5', description: 'Fatura nº 12', billId: 'f-1' }),
        entry({ id: 'l-6', description: 'Com cobrança', ...CHARGE }),
        entry({
          id: 'l-7',
          description: 'Pago pela cobrança',
          settled: true,
          status: 'settled',
          ...CHARGE,
          chargeStatus: 'RECEIVED',
        }),
      ]),
    });
    await screen.findByText('Honorários de dezembro');
    for (const label of [
      /^Honorários de dezembro/,
      /^Consulta inicial/,
      /^Aluguel/,
      /^Reforço de caixa/,
      /^Fatura nº 12/,
      /^Com cobrança/,
      /^Pago pela cobrança/,
    ])
      await hold(label);
    expect(openedMenus.map(({ options }) => options)).toEqual([
      ['Marcar como recebida', 'Editar', 'Excluir'],
      ['Desfazer baixa', 'Editar', 'Excluir'],
      ['Marcar como paga', 'Editar', 'Excluir'],
      ['Excluir'],
      ['Marcar como recebida', 'Editar'],
      ['Ver cobrança', 'Editar'],
      ['Ver cobrança', 'Editar'],
    ]);
    // O VoiceOver oferece as mesmas ações na própria linha.
    expect(
      screen
        .getByLabelText(/^Honorários de dezembro/)
        .props.accessibilityActions.map(({ name }: { name: string }) => name),
    ).toEqual(['Marcar como recebida', 'Editar', 'Excluir']);
  });

  test('dá baixa com a data de hoje e a conta do lançamento', async () => {
    chooseFromMenus('Marcar como paga');
    await open({ 'POST /financial/entries/l-3/settle': { ...RENT, settled: true, status: 'settled' } });
    await screen.findByText('Aluguel do escritório');
    await hold(/^Aluguel/);
    await fireEvent.press(await screen.findByText('Confirmar pagamento'));
    expect(await screen.findByText('Baixa registrada.')).toBeTruthy();
    expect(server.sent('POST /financial/entries/l-3/settle').map(({ body }) => body)).toEqual([
      { date: '2026-12-22', accountId: 'a-caixa' },
    ]);
    // A lista e o saldo são buscados de novo.
    await waitFor(() => expect(server.sent('GET /financial/entries').length).toBeGreaterThan(1));
    expect(server.sent('GET /financial/accounts').length).toBeGreaterThan(1);
  });

  test('a baixa recusada mantém a folha aberta e explica sem nomes técnicos', async () => {
    chooseFromMenus('Marcar como recebida');
    await open({
      'POST /financial/entries/l-1/settle': new Refusal(
        409,
        'ENTRY_HAS_CHARGE',
        'Este lançamento possui uma cobrança ativa no provedor de cobrança.',
      ),
    });
    await screen.findByText('Honorários de dezembro');
    await hold(/^Honorários de dezembro/);
    await fireEvent.press(await screen.findByText('Confirmar recebimento'));
    expect(
      await screen.findByText(
        'Este lançamento tem uma cobrança em aberto. Cancele a cobrança antes de alterar ou dar baixa.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Confirmar recebimento')).toBeTruthy();
  });

  test('excluir pergunta antes; a série mensal pergunta até onde', async () => {
    const asked = answerAlert('Excluir');
    chooseFromMenus('Excluir', 'Excluir', 'Excluir', 'Excluir');
    await open({ 'DELETE /financial/entries/:id': undefined });
    await screen.findByText('Honorários de dezembro');
    await hold(/^Honorários de dezembro/);
    expect(await screen.findByText('O lançamento foi excluído.')).toBeTruthy();
    expect(asked).toEqual(['Deseja excluir este lançamento? Honorários de dezembro']);
    await hold(/^Reforço de caixa/);
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1]).toMatch(/^Deseja excluir esta transferência\?/);

    // Desistir não exclui nada.
    const series = answerAlert('Cancelar');
    await hold(/^Aluguel/);
    await waitFor(() => expect(series).toHaveLength(1));
    expect(series[0]).toMatch(/^Excluir lançamento recorrente .* a série é encerrada\.$/);
    const [, , answers] = jest.mocked(Alert.alert).mock.lastCall!;
    expect(answers?.map(({ text }) => text)).toEqual([
      'Somente este lançamento',
      'Este e os próximos em aberto',
      'Cancelar',
    ]);
    expect(server.sent('DELETE /financial/entries/l-3')).toEqual([]);
    answerAlert('Este e os próximos em aberto');
    await hold(/^Aluguel/);
    await waitFor(() => expect(server.sent('DELETE /financial/entries/l-3')).toHaveLength(1));
    expect(
      ['l-1', 'l-4', 'l-3'].map((id) => server.sent(`DELETE /financial/entries/${id}`)[0].query.get('scope')),
    ).toEqual(['this', 'this', 'following']);
  });

  test('tocar abre o lançamento', async () => {
    await open();
    await fireEvent.press(await screen.findByLabelText(/^Honorários de dezembro/));
    expect(screen).toHavePathname('/financeiro/lancamentos/l-1');
  });
});

describe('acesso', () => {
  test('em escritório só para consulta não há como adicionar nem alterar', async () => {
    await open({}, { me: person({ tenant: { readOnly: true } }) });
    await screen.findByText('Honorários de dezembro');
    expect(screen.queryByLabelText('Adicionar lançamento')).toBeNull();
    const row = screen.getByLabelText(/^Honorários de dezembro/);
    await fireEvent(row, 'longPress');
    expect(openedMenus).toEqual([]);
    expect(row.props.accessibilityActions).toBeUndefined();
  });

  test('sem honorários no escritório, o menu não os oferece', async () => {
    chooseFromMenus('Transferência');
    await open({}, { me: person({ features: { billing: false } }) });
    await fireEvent.press(await screen.findByLabelText('Adicionar lançamento'));
    expect(openedMenus.map(({ options }) => options)).toEqual([
      ['Outras Entradas', 'Saída', 'Transferência'],
    ]);
    expect(screen).toHaveSearchParams({ tipo: 'transferencia' });
  });
});
