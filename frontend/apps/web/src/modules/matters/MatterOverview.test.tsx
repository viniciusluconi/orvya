import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { RecentMovements } from './MatterOverview';
import type { Overview } from './types';

vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ readOnly: false, canCreateActivity: () => false, can: () => true }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const movement = (id: string, extra = {}) => ({
  id,
  matterId: 'matter',
  instanceId: null,
  source: 'AUTOMATIC',
  contentHtml: `<p>Andamento ${id}</p>`,
  occurredAt: '2026-11-06T18:40:00.000Z',
  responsibleName: null,
  createdByName: null,
  permissions: { canEdit: false, canDelete: false },
  ...extra,
});

it('mostra a sugestão e o vínculo com a audiência nos últimos andamentos', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    items: [
      {
        event: 'SCHEDULED',
        action: 'CREATE',
        title: 'Audiência de conciliação',
        movementId: 'pendente',
        date: '2026-12-18',
        time: '14:30',
        previousDate: null,
        modality: 'VIRTUAL',
        activities: [],
        canApply: true,
        rule: 'SCHEDULED/AGENDADA_PARA',
        confidence: 0.9,
        feedback: null,
      },
    ],
  } as never);
  const data = {
    matter: { id: 'matter', title: 'Processo', cnjNumber: null, instances: [], isMonitored: true },
    movements: {
      total: 2,
      items: [
        movement('pendente'),
        movement('vinculado', {
          linkedActivities: [
            { id: 'hearing', title: 'Conciliação', status: 'OPEN', startAt: '2026-12-18T17:30:00.000Z' },
          ],
        }),
      ],
    },
  } as unknown as Overview;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/matters/matter?tab=data']}>
          <RecentMovements data={data} onAdd={() => {}} onNavigate={() => {}} />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  const badge = await screen.findByRole('group', {
    name: 'Sugestão de audiência: Criar audiência · 18/12/2026 · 14:30 · Virtual',
  });
  expect(badge.closest('tr')).toBe(screen.getByText('Andamento pendente').closest('tr'));
  const row = screen.getByText('Andamento vinculado').closest('tr')!;
  expect(
    within(row)
      .getByRole('link', { name: /^Conciliação · / })
      .getAttribute('href'),
  ).toBe('/app/matters/matter?tab=data&activity=hearing');
  expect(api.get).toHaveBeenCalledWith('/matters/matter/hearing-suggestions', undefined, expect.anything());
});
