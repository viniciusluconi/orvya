import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import CalculationPage from './CalculationPage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, feature: () => true, planFeature: () => true, readOnly: false }),
  useMe: () => ({ user: { id: 'u1', name: 'Pessoa', google: null, platformRole: 'NONE' }, tenant: { id: 't1', name: 'Escritório' }, membership: { profile: 'COORDINATOR' } }),
}));

const UNAVAILABLE = 'O índice IPC-IBGE (extinto) está indisponível: não há fonte com a série histórica. Escolha outro índice.';

function renderPage() {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/calculations/indices') {
      return {
        items: [
          { code: 'IPCA', label: 'IPCA (IBGE)', firstDate: '1980-01-01', coveredThrough: '2026-09-30', available: true, unavailableReason: null },
          { code: 'IPC_IBGE', label: 'IPC-IBGE (extinto)', firstDate: null, coveredThrough: null, available: false, unavailableReason: UNAVAILABLE },
        ],
      } as never;
    }
    return { items: [] } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/app/calculations/new', element: <CalculationPage /> }], { initialEntries: ['/app/calculations/new'] });
  render(<QueryClientProvider client={client}><FeedbackProvider><RouterProvider router={router} /></FeedbackProvider></QueryClientProvider>);
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('índice de correção sem fonte', () => {
  it('aparece como indisponível na seleção, com o motivo, em vez de "sem cobertura"', async () => {
    renderPage();
    const option = await screen.findByRole('option', { name: 'IPC-IBGE (extinto) — indisponível' });
    expect((option as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByRole('option', { name: 'IPCA (IBGE)' }) as HTMLOptionElement).disabled).toBe(false);
  });

  it('cálculo que já usa o índice mostra o motivo e não pede para aguardar a carga', async () => {
    renderPage();
    const select = await screen.findByLabelText('Índice de correção');
    await screen.findByRole('option', { name: 'IPC-IBGE (extinto) — indisponível' });
    fireEvent.change(select, { target: { value: 'IPC_IBGE' } });
    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByText(/Série ainda sem cobertura/)).toBeNull();
  });
});
