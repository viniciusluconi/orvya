import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SettingsTab from './SettingsTab';

const perms = vi.hoisted(() => ({ readOnly: false }));
vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ can: () => true, readOnly: perms.readOnly, feature: () => true }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  perms.readOnly = false;
});

const account = (id: string, extra = {}) => ({
  id,
  name: `Conta ${id}`,
  kind: 'OTHER',
  isDefault: false,
  isActive: true,
  startDate: null,
  openingBalance: '0',
  bankCode: null,
  agency: null,
  accountNumber: null,
  managerContactId: null,
  manager: null,
  chargeProvider: null,
  chargeEnabled: false,
  chargeStatus: null,
  balance: '0.00',
  forecastBalance: '0.00',
  openCharges: 0,
  ...extra,
});
function setup(section: string, accounts: unknown[] = [account('a')]) {
  const row = { id: 'x', name: 'Item', color: 'var(--primary)', status: 'ACTIVE', entriesCount: 0 };
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/financial/accounts') return accounts as never;
    if (path === '/financial/categories')
      return { count: 1, items: [{ ...row, parentId: null, allowsEntries: true, children: [] }] } as never;
    if (path === '/financial/cost-centers') return [row] as never;
    return [] as never;
  });
  render(
    <MemoryRouter initialEntries={[`/app/financial/settings?section=${section}`]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <FeedbackProvider>
          <SettingsTab />
        </FeedbackProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

it.each([
  ['accounts', 'Adicionar conta', 'Conta a'],
  ['categories', 'Adicionar categoria', 'Item'],
  ['cost-centers', 'Adicionar centro de custo', 'Item'],
])('em somente leitura, %s não oferece adicionar, editar nem excluir', async (section, add, name) => {
  perms.readOnly = true;
  setup(section);
  const cell = (await screen.findAllByText(name))[0];
  expect(screen.getByRole('button', { name: add }).getAttribute('aria-disabled')).toBe('true');
  for (const label of ['Editar', 'Excluir'])
    for (const button of screen.getAllByRole('button', { name: label }))
      expect((button as HTMLButtonElement).disabled, label).toBe(true);
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(cell);
  expect(screen.queryByRole('dialog')).toBeNull();
});
