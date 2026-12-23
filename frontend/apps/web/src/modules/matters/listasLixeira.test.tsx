import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import ConsultationsListPage from '@/modules/consultations/ConsultationsListPage';
import MattersListPage from './MattersListPage';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'u1', name: 'Pessoa' } }),
  usePerms: () => ({ readOnly: false, can: () => true, feature: () => true, canCreateActivity: () => true }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/modules/views/SavedViewTabs', () => ({ SavedViewTabs: () => null }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function open(page: ReactElement) {
  const list = (items: unknown[]) => ({ items, total: 1, grandTotal: 1, nextCursor: null }) as never;
  vi.spyOn(api, 'post').mockResolvedValue(
    list([
      {
        id: 'm1',
        title: 'Ana x Banco',
        type: 'LAWSUIT',
        status: 'ACTIVE',
        recordNumber: '0001',
        clientNames: [],
        clientIds: [],
        attachedCount: 0,
        tags: [],
      },
    ]),
  );
  vi.spyOn(api, 'get').mockImplementation(async (url) =>
    url === '/consultations'
      ? list([
          {
            id: 'c1',
            subject: 'Divórcio',
            status: 'ACTIVE',
            clients: [],
            clientIds: [],
            notesCount: 1,
            tags: [],
            matter: null,
            permissions: { canEdit: true, canDelete: true },
          },
        ])
      : ([] as never),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>{page}</FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('excluir atendimentos em lote diz que vão para a lixeira', async () => {
  open(<ConsultationsListPage />);
  fireEvent.click(await screen.findByRole('checkbox', { name: /Selecionar (?!todos)/ }));
  const bar = screen.getByRole('region', { name: 'Ações em lote' });
  fireEvent.click(within(bar).getByRole('button', { name: 'Excluir atendimentos' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('vão para a lixeira, onde ficam por 30 dias');
  expect(dialog.textContent).not.toContain('não pode ser desfeita');
});

it('lote de processos: encerrar avisa do monitoramento, no singular certo, e excluir fala da lixeira', async () => {
  open(<MattersListPage />);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar Ana x Banco' }));
  const action = async (name: string) => {
    const bar = screen.getByRole('region', { name: 'Ações em lote' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Mais' }));
    fireEvent.click(await screen.findByRole('menuitem', { name }));
  };
  await action('Encerrar');
  const closing = await screen.findByRole('dialog', { name: 'Encerrar 1 processo selecionado?' });
  expect(closing.textContent).toContain('O monitoramento no tribunal será desligado');
  fireEvent.click(within(closing).getByRole('button', { name: 'Cancelar' }));
  await action('Excluir');
  const removing = await screen.findByRole('dialog', { name: 'Deseja excluir 1 processo?' });
  expect(removing.textContent).toContain('vão para a lixeira, onde ficam por 30 dias');
  expect(removing.textContent).toContain('honorários a faturar e despesas sem fatura');
  expect(removing.textContent).not.toMatch(/desfeit/);
});
