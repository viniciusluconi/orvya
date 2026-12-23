import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { Entry } from './api';
import EntriesTab from './EntriesTab';

const perms = vi.hoisted(() => ({ readOnly: false, financial: true }));
vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ can: () => true, readOnly: perms.readOnly, feature: () => perms.financial }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('./FinancialPage', () => ({ AddEntryMenu: () => null }));

// O DOM é lido com espaço comum no lugar do espaço fixo da moeda.
const brl = (value: number) => formatBRL(value).replace(/\s/g, ' ');
const entry = (id: string, extra: Partial<Entry> = {}) => ({
  id,
  direction: 'IN',
  kind: 'HONORARY',
  description: `Lançamento ${id}`,
  value: '100.00',
  status: 'settled',
  settled: true,
  dueDate: '2026-11-20',
  settledAt: '2026-11-20',
  counterpart: { id: 'c1', name: 'Cliente' },
  accountId: 'a1',
  account: { id: 'a1', name: 'Caixa', chargeEnabled: true, chargeProvider: null },
  category: { id: 'k1', name: 'Honorários', color: 'var(--primary)', parentId: null },
  costCenter: null,
  matter: null,
  billId: null,
  isTransfer: false,
  recurrenceGroupId: null,
  recurringMonthly: false,
  chargeExternalId: null,
  chargeStatus: null,
  ...extra,
});
const account = (id: string, isActive: boolean, balance: string) => ({
  id,
  name: id,
  isActive,
  balance,
  forecastBalance: balance,
});
let entries: unknown[];
let accounts: unknown[];
let client: QueryClient;
beforeEach(() => {
  perms.readOnly = false;
  perms.financial = true;
  entries = [entry('e1'), entry('e2')];
  accounts = [account('nova', true, '5.00')];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/financial/accounts') return accounts as never;
    if (path === '/financial/categories') return { items: [] } as never;
    if (path === '/financial/cost-centers') return [] as never;
    return {
      items: entries,
      total: entries.length,
      nextCursor: null,
      totals: {
        settledBalance: '200.00',
        settledCount: 2,
        inPending: '0',
        inPendingCount: 1,
        outPending: '0',
        outPendingCount: 0,
      },
    } as never;
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
});
async function setup(url = '/?month=2026-11') {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <FeedbackProvider>
          <EntriesTab />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findAllByText('Lançamento e1');
}

it('desfazer baixas em lote pede confirmação antes de mexer nos lançamentos', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  await setup();
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  fireEvent.click(await screen.findByRole('button', { name: /Desfazer baixas/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Desfazer baixas: 2 registros?' });
  expect(within(dialog).getByText(/datas de recebimento e de pagamento serão apagadas/)).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Desfazer baixas' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
});

it('filtrar por uma conta inativa mostra o saldo dela', async () => {
  accounts = [account('velha', false, '300.00'), account('nova', true, '5.00')];
  await setup('/?month=2026-11&accountId=velha');
  expect(await screen.findByText(`Saldo: 1 conta, ${brl(300)}`)).toBeTruthy();
});

it('sem filtro avisa que o saldo soma só as contas ativas quando uma inativa ainda tem saldo', async () => {
  accounts = [account('velha', false, '300.00'), account('nova', true, '5.00')];
  await setup();
  expect(await screen.findByText(`${brl(5)} previsto, só contas ativas`)).toBeTruthy();
  cleanup();
  client.clear();
  accounts = [account('velha', false, '0.00'), account('nova', true, '5.00')];
  await setup();
  expect(await screen.findByText(`${brl(5)} previsto`)).toBeTruthy();
});

it('em somente leitura a linha não oferece baixa, desfazer, edição nem exclusão', async () => {
  perms.readOnly = true;
  entries = [entry('e1'), entry('e2', { settled: false, settledAt: null, status: 'pending' })];
  await setup();
  for (const name of ['Marcar como recebida', 'Desfazer baixa', 'Editar', 'Excluir'])
    for (const button of screen.getAllByRole('button', { name }))
      expect((button as HTMLButtonElement).disabled, name).toBe(true);
});

it('só marca como mensal o lançamento de série que continua', async () => {
  entries = [
    entry('e1', { recurrenceGroupId: 'g1', recurringMonthly: false }),
    entry('e2', { recurrenceGroupId: 'g2', recurringMonthly: true }),
  ];
  await setup();
  expect(screen.getAllByRole('img', { name: 'Lançamento mensal' })).toHaveLength(1);
});

it('o Saldo só leva às contas quando o plano inclui as configurações do Financeiro', async () => {
  await setup();
  expect((await screen.findByRole('link', { name: /^Saldo:/ })).getAttribute('href')).toContain('settings');
  cleanup();
  client.clear();
  perms.financial = false;
  await setup();
  expect(await screen.findByText(/^Saldo: 1 conta/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: /^Saldo:/ })).toBeNull();
});

it('mostra o valor recebido quando o cliente pagou com juros, multa ou desconto', async () => {
  entries = [
    entry('e1', { chargeStatus: 'RECEIVED', chargePaidValue: '103.50' }),
    entry('e2', { chargeStatus: 'RECEIVED', chargePaidValue: '100' }),
  ];
  await setup();
  expect(screen.getAllByText(/^Recebido /).map((el) => el.textContent?.replace(/\s/g, ' '))).toEqual([
    `Recebido ${brl(103.5)}`,
  ]);
});

it('o Realizado diz que soma os lançamentos com vencimento no mês', async () => {
  await setup();
  expect(screen.getByText('2 lançamentos com vencimento no mês')).toBeTruthy();
  expect(screen.getByText('1 lançamento')).toBeTruthy();
});
