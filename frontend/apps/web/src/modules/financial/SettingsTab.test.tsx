import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  ...extra,
});
function setup(section: string, accounts: unknown[] = [account('a')]) {
  const row = { id: 'x', name: 'Item', color: `#${'0'.repeat(6)}`, status: 'ACTIVE', entriesCount: 0 };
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

it('excluir conta credenciada avisa das cobranças em aberto; conta comum, não', async () => {
  setup('accounts', [
    account('a', { chargeEnabled: true, chargeProvider: 'EFI' }),
    account('b'),
    account('c', { isDefault: true }),
  ]);
  await screen.findAllByText('Conta a');
  const [first, second] = screen.getAllByRole('button', { name: 'Excluir' });
  fireEvent.click(first);
  const dialog = await screen.findByRole('dialog', { name: 'Excluir a conta "Conta a"?' });
  expect(dialog.textContent).toMatch(/cobranças em aberto desta conta continuam válidas no provedor/);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
  fireEvent.click(second);
  const plain = await screen.findByRole('dialog', { name: 'Excluir a conta "Conta b"?' });
  expect(plain.textContent).not.toMatch(/cobranças/);
  fireEvent.click(within(plain).getByRole('button', { name: 'Cancelar' }));
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  fireEvent.click(await screen.findByRole('button', { name: /Excluir contas/ }));
  expect((await screen.findByRole('dialog', { name: /Excluir contas/ })).textContent).toMatch(
    /os pagamentos deixam de ser acompanhados/,
  );
});

it('desativar conta credenciada avisa que as cobranças saem da tela', async () => {
  setup('accounts', [account('a', { chargeEnabled: true, chargeProvider: 'EFI' })]);
  await screen.findAllByText('Conta a');
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  const dialog = await screen.findByRole('dialog', { name: 'Editar conta' });
  expect(within(dialog).queryByText(/saem da tela Cobranças/)).toBeNull();
  fireEvent.click(within(dialog).getByRole('switch', { name: 'Ativa' }));
  expect(within(dialog).getByText(/saem da tela Cobranças/)).toBeTruthy();
});

it.each([
  ['accounts', 'Editar conta', /^Nome/, 'Conta a', '/financial/accounts/a'],
  ['categories', 'Editar categoria', /^Nome/, 'Item', '/financial/categories/x'],
  ['cost-centers', 'Editar centro de custo', /^Nome/, 'Item', '/financial/cost-centers/x'],
])('%s: a edição manda só o que a pessoa mudou', async (section, title, label, name, path) => {
  setup(section, [account('a', { isDefault: true, openingBalance: '500' })]);
  const put = vi.spyOn(api, 'put').mockResolvedValue({ id: 'x' } as never);
  await screen.findAllByText(name);
  fireEvent.click(screen.getAllByRole('button', { name: 'Editar' })[0]);
  const dialog = await screen.findByRole('dialog', { name: title });
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value: 'Nome novo' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith(path, { name: 'Nome novo' }));
});
