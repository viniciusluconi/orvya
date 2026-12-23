import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import CalculationsPage from './CalculationsPage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, feature: () => true, planFeature: () => true, readOnly: false }),
  useMe: () => ({
    user: {
      id: 'u1',
      name: 'Pessoa',
      google: null,
      platformRole: 'SUPER_ADMIN',
      platformAreas: ['PLATFORM'],
    },
    tenant: { id: 't1', name: 'Escritório' },
    membership: { profile: 'COLLABORATOR' },
    features: { rgpsCalculations: true },
  }),
}));

function show(element: ReactElement, path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '*', element }], { initialEntries: [path] });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

const debt = (id: string, extra: object = {}) => ({
  id,
  description: `Cálculo ${id}`,
  status: 'COMPUTED',
  updateDate: '2026-10-01T00:00:00.000Z',
  grandTotalDisplay: '1000.00',
  matter: null,
  contact: null,
  canManage: true,
  ...extra,
});
const page = (items: object[]) => ({ items, total: items.length, offset: 0, limit: 25 }) as never;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ações em lote dos cálculos', () => {
  it('espera a janela do limite de PDFs e baixa todos os selecionados', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'get').mockResolvedValue(page([debt('c1'), debt('c2')]));
    let refused = 0;
    const download = vi.spyOn(api, 'download').mockImplementation(async (path) => {
      if (path.includes('c2') && refused++ < 2)
        throw new ApiError(429, 'RATE_LIMITED', 'Muitas tentativas. Aguarde e tente novamente.');
    });
    show(<CalculationsPage />, '/app/calculos');
    await screen.findByText('Cálculo c1');
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Selecionar todos desta página' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Baixar PDFs' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(21_000);
    });
    expect(await screen.findByText('2 de 2 registros processados.')).toBeTruthy();
    expect(download).toHaveBeenCalledTimes(4);
  });
});
