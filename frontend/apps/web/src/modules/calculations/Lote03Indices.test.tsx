import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import CalculationsPage from './CalculationsPage';
import IndicesPage from './IndicesPage';
import SavedCalculationsPage from './SavedCalculationsPage';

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

  it('oferece recalcular e excluir só nos cálculos que a pessoa gerencia', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      page([debt('c1'), debt('c2', { canManage: false, status: 'STALE' })]),
    );
    show(<CalculationsPage />, '/app/calculos');
    const row = (await screen.findByText('Cálculo c2')).closest('tr')!;
    fireEvent.click(within(row).getByRole('checkbox'));
    const action = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
    await screen.findByRole('button', { name: 'Excluir cálculos' });
    expect(action('Excluir cálculos').disabled).toBe(true);
    expect(action('Recalcular').disabled).toBe(true);
    expect(action('Duplicar cálculos').disabled).toBe(false);
    expect(action('Baixar PDFs').disabled).toBe(false);
    fireEvent.click(within(screen.getByText('Cálculo c1').closest('tr')!).getByRole('checkbox'));
    await waitFor(() => expect(action('Excluir cálculos').disabled).toBe(false));
  });
});

describe('Meus cálculos', () => {
  const saved = {
    id: 'r1',
    type: 'BENEFICIOS',
    typeLabel: 'RGPS Benefícios',
    description: 'Aposentadoria',
    status: 'COMPUTED',
    summaryLabel: 'Maior RMI',
    summaryValue: '3456.78',
    matter: { id: 'm1', title: 'Processo 1' },
    contact: null,
    updatedAt: '2026-12-24T01:00:00.000Z',
    canManage: true,
  };

  it('mostra a data da alteração no fuso de Brasília, não em UTC', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(page([saved]));
    show(<SavedCalculationsPage />, '/app/calculos/meus');
    await screen.findByText('Aposentadoria');
    expect(screen.getByText('23/12/2026')).toBeTruthy();
    expect(screen.queryByText('24/12/2026')).toBeNull();
  });

  it('filtra pelo processo e pela pessoa do endereço', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue(page([saved]));
    show(<SavedCalculationsPage />, '/app/calculos/meus?matterId=m1&contactId=p1');
    await screen.findByText('Aposentadoria');
    expect(get).toHaveBeenCalledWith(
      '/saved-calculations',
      expect.objectContaining({ matterId: 'm1', contactId: 'p1' }),
      expect.anything(),
    );
    expect(screen.getByText(/^1 de 1 cálculo/)).toBeTruthy();
  });
});

describe('importação de índices por planilha', () => {
  const upload = async (result: object) => {
    vi.spyOn(api, 'get').mockImplementation(
      async (url) => (url === '/superadmin/economic-indexes' ? [] : { items: [], total: 0 }) as never,
    );
    vi.spyOn(api, 'upload').mockResolvedValue(result as never);
    show(<IndicesPage />, '/superadmin/integracoes/indices');
    const button = await screen.findByRole('button', { name: 'Importar planilha' });
    fireEvent.change(document.querySelector('input[type=file]')!, {
      target: { files: [new File(['IPCA;2026-01;0,45'], 'indices.csv', { type: 'text/csv' })] },
    });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
  };

  it('concorda o número de valores e de linhas recusadas', async () => {
    await upload({ imported: 1, codes: ['IPCA'], errors: [{ line: 2, message: 'Valor inválido.' }] });
    expect(await screen.findByText('1 valor importado. 1 linha não pôde ser lida.')).toBeTruthy();
    cleanup();
    await upload({ imported: 2, codes: ['IPCA'], errors: [] });
    expect(await screen.findByText('2 valores importados.')).toBeTruthy();
    cleanup();
    await upload({ imported: 1, codes: ['IPCA'], errors: [] });
    expect(await screen.findByText('1 valor importado.')).toBeTruthy();
  });
});
