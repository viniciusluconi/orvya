import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import MatterDetailPage from './MatterDetailPage';

const perms = vi.hoisted(() => ({
  readOnly: false,
  can: () => true,
  canCreateActivity: () => false,
  feature: () => true,
}));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'u1', name: 'Pessoa' } }),
  usePerms: () => perms,
  useRefreshMe: () => vi.fn(),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/app/quickAddContext', () => ({ useAmbientQuickAdd: () => ({ publish: () => {} }) }));
vi.mock('@/modules/comments/FollowButton', () => ({ FollowButton: () => null }));
vi.mock('@/modules/captain/CaptainCards', () => ({ MatterCaptainCard: () => null }));
vi.mock('../tags/TagPicker', () => ({ TagPicker: () => null }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  perms.readOnly = false;
});

const matter = (over = {}) => ({
  id: 'matter',
  title: 'Ana x Banco',
  type: 'LAWSUIT',
  status: 'ACTIVE',
  recordNumber: '0007',
  cnjNumber: '10001236420268260100',
  cnjFormatted: '1000123-64.2026.8.26.0100',
  instance: 'FIRST',
  subject: 'Cobrança de aluguel',
  notes: 'Ligar antes da audiência\nFalar com o contador',
  isMonitored: true,
  monitorStatus: null,
  instances: [],
  parties: [],
  visibility: 'PUBLIC',
  createdAt: '2026-10-01T12:00:00Z',
  permissions: { canEdit: true, canDelete: true },
  ...over,
});
function open(over = {}) {
  const m = matter(over);
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/matters/matter/overview')
      return {
        matter: m,
        movements: { total: 0, items: [] },
        instances: { items: [] },
        attachments: { parent: null, children: [] },
        nextActivities: { open: 0, done: 0, overdue: 0, canceled: 0, items: [] },
        documents: { total: 0, items: [] },
      } as never;
    return { items: [], total: 0, nextCursor: null } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/matters/matter']}>
          <Routes>
            <Route path="/app/matters/:id" element={<MatterDetailPage />} />
            <Route path="*" element={<p>Outra página</p>} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}
it('mostra assunto e observações na visão geral, com o botão de editar', async () => {
  open();
  const text = await screen.findByText(/Ligar antes da audiência/);
  expect(text.textContent).toContain('Falar com o contador');
  screen.getByText('Cobrança de aluguel');
  fireEvent.click(screen.getByRole('button', { name: 'Editar assunto e observações' }));
  const dialog = await screen.findByRole('dialog', { name: 'Editar assunto e observações' });
  expect(within(dialog).getByText('Ana x Banco')).toBeTruthy();
});

it('sem poder editar, mostra o texto e não o botão; no extrajudicial, o assunto é a descrição', async () => {
  open({ type: 'CASE', permissions: { canEdit: false, canDelete: false }, notes: null });
  await screen.findByText('Cobrança de aluguel');
  screen.getByText('Descrição e observações');
  expect(screen.queryByRole('button', { name: /observações/ })).toBeNull();
});
