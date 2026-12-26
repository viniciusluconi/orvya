import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import ActivityPage from './ActivityPage';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function renderPage(url = '/superadmin/activity') {
  const get = vi
    .spyOn(api, 'get')
    .mockImplementation(async () => ({ data: [], page: 1, pageSize: 30, total: 0 }) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <FeedbackProvider>
          <ActivityPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  /** Filtro de ação da última consulta à lista. */
  const lastAction = () => {
    const query = get.mock.calls.filter(([path]) => path === '/superadmin/audit-logs').at(-1)?.[1];
    return { action: query?.action, actionExcept: query?.actionExcept };
  };
  return { lastAction };
}

describe('Atividades por área', () => {
  it('separa as faturas da cobrança automática', async () => {
    const { lastAction } = renderPage();
    await waitFor(() => expect(lastAction()).toEqual({ action: undefined, actionExcept: undefined }));
    fireEvent.click(screen.getByRole('button', { name: 'Cobranças' }));
    await waitFor(() =>
      expect(lastAction()).toEqual({ action: 'billing.invoice.', actionExcept: undefined }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cobrança automática e notificações' }));
    await waitFor(() =>
      expect(lastAction()).toEqual({ action: 'billing.', actionExcept: 'billing.invoice.' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Escritórios' }));
    await waitFor(() => expect(lastAction()).toEqual({ action: 'tenant.', actionExcept: undefined }));
  });

  it('exporta o CSV com o mesmo recorte da área aberta pelo endereço', async () => {
    const download = vi.spyOn(api, 'download').mockResolvedValue(undefined as never);
    renderPage('/superadmin/activity?action=billing.');
    fireEvent.click(await screen.findByRole('button', { name: 'Exportar CSV' }));
    await waitFor(() =>
      expect(download).toHaveBeenCalledWith(
        '/superadmin/audit-logs/export.csv',
        expect.objectContaining({ action: 'billing.', actionExcept: 'billing.invoice.' }),
        'orvya-atividades.csv',
      ),
    );
  });
});
