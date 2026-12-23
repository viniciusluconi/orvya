import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { NavigationCoordinator } from '@/app/NavigationCoordinator';
import { api } from '@/lib/api';
import { ChargeProviderSettings } from './ChargeProviderPage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, readOnly: false }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
const settings = {
  finePct: 2,
  interestPct: 1,
  discount: { value: 5, type: 'PERCENTAGE', dueDateLimitDays: 0 },
  instructions: '',
  notifyPayer: false,
  registerFees: true,
  daysToWriteOff: null,
};
const view = {
  accountId: 'a',
  accountName: 'Caixa',
  provider: 'ASAAS',
  enabled: true,
  environment: 'PRODUCTION',
  keyMasked: '••••1234',
  walletId: 'w',
  status: 'ACTIVE',
  webhookUrl: 'https://exemplo.test/w',
  webhookId: 'h',
  lastEventAt: null,
  credentialedAt: null,
  settings,
  simulatedAvailable: false,
};

function mount(data: object = view) {
  vi.spyOn(api, 'get').mockResolvedValue(data as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const router = createMemoryRouter(
    [
      {
        element: <NavigationCoordinator />,
        children: [
          { path: '/conta', element: <ChargeProviderSettings accountId="a" /> },
          { path: '/outra', element: <p>Outra página</p> },
        ],
      },
    ],
    { initialEntries: ['/conta'] },
  );
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return router;
}

it('02-3b-19: cancelar a troca de chave descarta o que foi digitado', async () => {
  const router = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Trocar chave' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Sandbox (testes)' }));
  fireEvent.change(document.getElementById('as-key')!, { target: { value: '$aact_hmlg_abc' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!);
  fireEvent.click(await screen.findByRole('button', { name: 'Trocar chave' }));
  expect((document.getElementById('as-key') as HTMLInputElement).value).toBe('');
  expect(
    (screen.getByRole('radio', { name: 'Produção' }) as HTMLInputElement).getAttribute('aria-checked') ?? '',
  ).toBe('true');
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!);
  await act(async () => {
    void router.navigate('/outra');
  });
  expect(await screen.findByText('Outra página')).toBeTruthy();
});

it('02-3b-19: cancelar a troca de chave mantém o que foi mudado nos padrões', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Trocar chave' }));
  fireEvent.change(document.getElementById('as-fine')!, { target: { value: '3' } });
  fireEvent.change(document.getElementById('as-key')!, { target: { value: '$aact_prod_abc' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!);
  expect((document.getElementById('as-fine') as HTMLInputElement).value).toBe('3');
});
