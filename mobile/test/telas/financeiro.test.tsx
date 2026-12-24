import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { chooseFromMenus, openedMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server } from '../telas';
import { account, BANK, entry, freezeToday, LISTS, page } from '../dados/financeiro';
import { FinancialScreen } from '@/features/financeiro/FinancialScreen';

const open = (url: string, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    url,
    { _layout: Stack as ComponentType, financeiro: FinancialScreen },
    {
      ...LISTS,
      'GET /financial/entries': page([entry()]),
      'GET /billing/summary': {
        honoraries: { count: 1, gross: '10.00', billedReceivedNet: '0.00', toBillNet: '10.00' },
        expenses: { count: 0, reimbursed: '0.00', toReimburse: '0.00' },
        advances: { count: 0, advanced: '0.00', used: '0.00', balance: '0.00' },
      },
      'GET /honoraries': { items: [], nextCursor: null, total: 0 },
      'GET /expenses': { items: [], nextCursor: null, total: 0 },
      ...answers,
    },
    { others: ['honorarios/novo', 'financeiro/lancamentos/novo'], ...options },
  );
const tabs = () => screen.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel);
const membership = (changes: Record<string, unknown>) => ({
  me: person({ membership: { isAdmin: false, ...changes } as never }),
});

beforeEach(freezeToday);
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('abas conforme o acesso', () => {
  test('com tudo liberado', async () => {
    await open('/financeiro');
    expect(await screen.findByText('Honorários de dezembro')).toBeTruthy();
    expect(tabs()).toEqual(['Lançamentos', 'Faturas', 'Honorários', 'Despesas', 'Contas']);
  });

  test('só com honorários, nada do financeiro é consultado', async () => {
    await open('/financeiro', {}, membership({ canAccessFinancial: false, canAccessHonoraries: true }));
    expect(await screen.findByRole('tab', { name: 'Honorários' })).toBeTruthy();
    expect(tabs()).toEqual(['Honorários', 'Despesas']);
    expect(server.requests.filter(({ path }) => path.startsWith('/financial'))).toEqual([]);
  });

  test('sem o financeiro completo ficam os lançamentos, e o saldo não leva às contas', async () => {
    await open(
      '/financeiro?aba=faturas',
      {},
      { me: person({ features: { financial: false, billing: false } }) },
    );
    expect(await screen.findByText('Honorários de dezembro')).toBeTruthy();
    expect(screen.queryAllByRole('tab')).toEqual([]);
    expect((await screen.findByLabelText(/^Saldo de 2 contas/)).props.accessibilityRole).toBeUndefined();
  });

  test('sem nenhum acesso, explica a quem pedir', async () => {
    await open('/financeiro', {}, membership({ canAccessFinancial: false, canAccessHonoraries: false }));
    expect(await screen.findByText('Acesso restrito')).toBeTruthy();
    expect(server.requests.filter(({ path }) => /financial|billing/.test(path))).toEqual([]);
  });

  test('o "+" acompanha a aba', async () => {
    chooseFromMenus('Honorário com % no êxito');
    await open('/financeiro?aba=despesas');
    await fireEvent.press(await screen.findByLabelText('Adicionar despesa'));
    expect(openedMenus.map(({ options }) => options)).toEqual([
      ['Honorário', 'Honorário com % no êxito', 'Despesa'],
    ]);
    expect(screen).toHavePathname('/honorarios/novo');
    expect(screen).toHaveSearchParams({ tipo: 'exito' });
  });
});

describe('contas', () => {
  test('mostra saldos e dados de cada conta, só para consulta', async () => {
    await open('/financeiro?aba=contas', {
      'GET /financial/accounts': [
        account(),
        BANK,
        account({ id: 'a-velha', name: 'Conta antiga', isDefault: false, isActive: false, balance: '10.00' }),
      ],
    });
    expect(
      await screen.findByLabelText(
        'Banco Exemplo, Ativa, Emite cobranças, 999 - Banco Exemplo · Ag. 0001-2 · C/C 12345-6, saldo -R$ 200,10, previsto -R$ 100,00',
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText(/^Caixa do escritório, Ativa, Padrão, Outros/)).toBeTruthy();
    expect(screen.getByLabelText(/^Conta antiga, Inativa/)).toBeTruthy();
    // A conta inativa não entra no saldo.
    expect(screen.getByLabelText('Saldo: R$ 1.299,90, R$ 1.800,10 previsto')).toBeTruthy();
    expect(screen.queryByLabelText(/^Adicionar/)).toBeNull();
  });

  test('sem contas e com falha', async () => {
    await open('/financeiro?aba=contas', { 'GET /financial/accounts': [] });
    expect(await screen.findByText('Nenhuma conta cadastrada')).toBeTruthy();
  });

  test('falha ao carregar oferece tentar de novo', async () => {
    await open('/financeiro?aba=contas', {
      'GET /financial/accounts': new Refusal(422, 'ERRO', 'Contas indisponíveis.'),
    });
    expect(await screen.findByText('Contas indisponíveis.')).toBeTruthy();
    server.on(LISTS);
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Banco Exemplo')).toBeTruthy();
  });
});
