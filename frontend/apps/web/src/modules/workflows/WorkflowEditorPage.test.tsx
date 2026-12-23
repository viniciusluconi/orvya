import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import WorkflowEditorPage from './WorkflowEditorPage';

vi.mock('@/lib/auth', () => ({ usePerms: () => ({ can: () => true, feature: () => true }) }));
vi.mock('@/modules/admin/AdminTabs', () => ({ AdminTabs: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('salva com a versão que a pessoa abriu e mostra o conflito sem perder a edição', async () => {
  const step = {
    id: 's1',
    type: 'TASK',
    title: 'Separar documentos',
    sign: 1,
    days: 2,
    businessDays: true,
    baseDate: 'ACTIVITY_DATE',
    priority: 0,
    responsibleMode: 'CREATOR',
    responsibleUserId: null,
  };
  let version = 'v1';
  vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
    path === '/workflows/w1'
      ? { id: 'w1', title: 'Contestação', description: null, steps: [step], version }
      : []) as typeof api.get);
  vi.spyOn(api, 'post').mockResolvedValue({ dates: ['2026-12-28'] } as never);
  const put = vi
    .spyOn(api, 'put')
    .mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'Este workflow foi alterado por outra pessoa.'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/app/workflows/:id', element: <WorkflowEditorPage /> }], {
    initialEntries: ['/app/workflows/w1'],
  });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  const title = (await screen.findByLabelText(/^Título/)) as HTMLInputElement;
  await waitFor(() => expect(title.value).toBe('Contestação'));
  fireEvent.change(title, { target: { value: 'Contestação — rito comum' } });
  // Outra pessoa salva, e a consulta é refeita: o formulário continua sobre a versão que ele mostra.
  version = 'v2';
  await client.refetchQueries({ queryKey: ['workflow', 'w1'] });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar workflow' }));
  await screen.findByText('Este workflow foi alterado por outra pessoa.');
  expect(put.mock.calls[0][0]).toBe('/workflows/w1');
  expect(put.mock.calls[0][2]).toEqual({ 'If-Match': 'v1' });
  expect(title.value).toBe('Contestação — rito comum');
  client.clear();
});
