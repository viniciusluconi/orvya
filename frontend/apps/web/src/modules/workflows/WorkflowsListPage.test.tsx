import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import WorkflowsListPage from './WorkflowsListPage';

const permissions = vi.hoisted(() => ({
  readOnly: false,
  admin: false,
  feature: () => true,
  planFeature: () => true,
  can(action: string) {
    return action === 'admin.access' && this.admin;
  },
}));
// Para o administrador, as abas das configurações (AdminTabs) também leem a sessão (useMe).
vi.mock('@/lib/auth', () => ({
  usePerms: () => permissions,
  useMe: () => ({
    user: { id: 'u1', name: 'Pessoa', google: null, platformRole: 'NONE' },
    tenant: { id: 't1', name: 'Escritório' },
    membership: { profile: 'ADMIN' },
    features: {},
  }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  permissions.admin = false;
});

function setup(rows: object[]) {
  vi.spyOn(api, 'get').mockResolvedValue(rows as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <WorkflowsListPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const row = { id: 'w', title: 'Contestação', description: null, stepCount: 2 };

it('quem não administra o escritório só consulta os workflows', async () => {
  setup([row]);
  await screen.findByText('Contestação');
  expect(screen.queryByRole('button', { name: 'Criar workflow' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Excluir' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
});

it('administrador cria, edita e exclui', async () => {
  permissions.admin = true;
  setup([row]);
  await screen.findByText('Contestação');
  for (const name of ['Criar workflow', 'Editar', 'Excluir'])
    expect(screen.getByRole('button', { name })).toBeTruthy();
});
