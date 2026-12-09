import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import type { Activity } from '@/modules/activities/api';
import { MatterActivitiesTab } from './MatterActivitiesTab';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'synthetic-user' } }),
  usePerms: () => ({
    member: { userId: 'synthetic-user' },
    readOnly: false,
    canCreateActivity: () => false,
    can: () => true,
    feature: () => true,
  }),
}));
vi.mock('@/lib/lookups', () => ({ useMembers: () => ({ name: () => 'Pessoa sintética' }) }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/modules/activities/ActivityOverlay', () => ({
  ResponsibleEditor: () => null,
  ScheduleButton: () => null,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(path = '/app/matters/m1/activities') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={[path]}>
          <MatterActivitiesTab matterId="m1" />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

const activity = (id: string, status: Activity['status'], title: string) =>
  ({
    id,
    type: 'TASK',
    title,
    status,
    priority: 0,
    participantIds: [],
    responsibleId: 'synthetic-user',
    createdById: 'synthetic-user',
    matter: null,
    dueDate: '2026-12-09',
    startAt: null,
    endAt: null,
    permissions: { canEdit: true, canDelete: false, canComplete: true },
  }) as unknown as Activity;

it('busca todas as situações de uma vez, sem filtros na tela', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({ items: [], total: 0, nextCursor: null } as never);
  open();
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({ matterId: 'm1', status: 'ALL', sort: 'dueDate:asc' }),
      expect.anything(),
    ),
  );
  expect(screen.queryByRole('combobox', { name: 'Situação das atividades' })).toBeNull();
  expect(screen.queryByLabelText('Pesquisar atividades do processo')).toBeNull();
});

it('agrupa em Em aberto, Concluídas e Canceladas, com as contagens nos accordions', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    items: [
      activity('a1', 'OPEN', 'Protocolar embargos'),
      activity('a2', 'DONE', 'Visita ao cartório'),
      activity('a3', 'CANCELED', 'Ligação cancelada'),
    ],
    total: 3,
    nextCursor: null,
  } as never);
  open();
  expect(await screen.findByText('Em aberto (1)')).not.toBeNull();
  expect(screen.getByText('Concluídas (1)')).not.toBeNull();
  expect(screen.getByText('Canceladas (1)')).not.toBeNull();
  // Em aberto começa expandido: a atividade aparece sem clicar em nada.
  expect(screen.getByText('Protocolar embargos')).not.toBeNull();
});

it('o atalho de vencidas do resumo cai nas abertas (a busca continua ALL)', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({ items: [], total: 0, nextCursor: null } as never);
  open('/app/matters/m1/activities?activityStatus=OVERDUE');
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({ status: 'ALL' }),
      expect.anything(),
    ),
  );
});
