import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CHARGE_GROUPS } from '@orvya/shared';
import type { Account } from '@/modules/financial/api';
import type { ChargeMirror } from './api';
import ChargesTab from './ChargesTab';
import { ContactChargesTab } from './ContactChargesTab';
import { chargeRow, chargesPage, mockCharges, openWithProviders } from './chargesTestKit';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({
    can: () => true,
    canCreateActivity: () => true,
    feature: () => true,
    planFeature: () => true,
    readOnly: false,
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const account = {
  id: 'acc',
  name: 'Conta',
  isDefault: true,
  chargeProvider: 'EFI',
  chargeEnvironment: 'PRODUCTION',
} as unknown as Account;
const group = { value: '100.00', netValue: '100.00', count: 12, customers: 3, share: 0.25 };
const summary = (mirror: ChargeMirror | null = null) => ({
  groups: Object.fromEntries(CHARGE_GROUPS.map((g) => [g, group])),
  mirror,
});
const mirror = { syncedAt: '2026-12-01T10:00:00.000Z', from: '2025-08-10', problem: null, message: null };

it('02-2-24: o cartão abre a lista sem a busca e sem "Minhas cobranças", que ele não conta', async () => {
  mockCharges(
    'EFI',
    () => chargesPage([chargeRow('1')]),
    (path) => (path.endsWith('/summary') ? summary() : {}),
  );
  const page = openWithProviders(
    <ChargesTab accounts={[account]} creating={false} onCreatingChange={vi.fn()} />,
    '/?q=maria&mine=true&source=ORVYA',
  );
  fireEvent.click(await screen.findByRole('button', { name: /^Vencidas: 12 cobranças/ }));
  await waitFor(() => expect(page.search()).toBe('?status=OVERDUE&period=this-month'));
  expect(screen.getByRole<HTMLInputElement>('searchbox', { name: 'Buscar cobranças' }).value).toBe('');
});

it('02-1b-15: os cartões de "Todo o período" dizem desde quando contam', async () => {
  mockCharges(
    'EFI',
    () => chargesPage([chargeRow('1')]),
    (path) => (path.endsWith('/summary') ? summary(mirror) : {}),
  );
  openWithProviders(<ChargesTab accounts={[account]} creating={false} onCreatingChange={vi.fn()} />);
  const period = await screen.findByRole('button', { name: 'Período: Este mês' });
  await screen.findByRole('button', { name: /^Vencidas: 12/ });
  expect(screen.queryByText(/emitidas desde/)).toBeNull();
  fireEvent.click(period);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Todo o período' }));
  expect(await screen.findByText(/emitidas desde 10\/08\/2025/)).toBeTruthy();
});

it('02-T2-41 e 02-1b-14: a aba do contato diz desde quando mostra e se a conta não sincronizou', async () => {
  const accounts = [{ id: 'acc', name: 'Conta', provider: 'EFI', mirror }];
  let body = { items: [chargeRow('1')], accounts };
  mockCharges(
    'EFI',
    () => chargesPage([]),
    () => body,
  );
  openWithProviders(<ContactChargesTab contactId="c1" />);
  expect(await screen.findByText(/emitidas desde 10\/08\/2025/)).toBeTruthy();
  cleanup();
  body = {
    ...body,
    accounts: [
      { ...accounts[0], mirror: { ...mirror, problem: 'UNAVAILABLE', message: 'Efí fora do ar.' } as never },
    ],
  };
  openWithProviders(<ContactChargesTab contactId="c1" />);
  expect(await screen.findByText('Lista sem as últimas mudanças da Efí')).toBeTruthy();
});
