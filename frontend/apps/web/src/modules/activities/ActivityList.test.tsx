import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ActivityList } from './ActivityList';
import { ActivityBulkScope } from './ActivityBulk';
import type { Activity } from './api';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'synthetic-user' } }),
  usePerms: () => ({ member: { userId: 'synthetic-user' }, readOnly: false }),
}));
vi.mock('@/lib/lookups', () => ({ useMembers: () => ({ name: () => 'Pessoa sintética' }) }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('./ActivityOverlay', () => ({ ResponsibleEditor: () => null, ScheduleButton: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  ['OPEN', 'Concluir tarefa'],
  ['DONE', 'Marcar como não concluída'],
  ['CANCELED', 'Reabrir tarefa'],
] as const)(
  'mostra a dica do concluir em %s, sem o botão de prioridade na linha',
  async (status, completionLabel) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({});
    const activity = {
      id: 'synthetic-activity',
      type: 'TASK',
      title: 'Atividade sintética',
      status,
      priority: 0,
      participantIds: [],
      responsibleId: 'synthetic-user',
      createdById: 'synthetic-user',
      matter: null,
      dueDate: null,
      startAt: null,
      endAt: null,
      permissions: { canEdit: true, canDelete: false, canComplete: true },
    } as unknown as Activity;
    const view = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <FeedbackProvider>
            <ActivityBulkScope items={[activity]}>
              <ActivityList items={[activity]} onOpen={vi.fn()} />
            </ActivityBulkScope>
          </FeedbackProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('checkbox')).toBeNull();
    const completion = screen.getByRole('button', { name: completionLabel });
    expect(completion.getAttribute('aria-pressed')).toBe(String(status === 'DONE'));
    expect(
      completion.querySelector('[data-activity-completion]')?.getAttribute('data-activity-completion'),
    ).toBe(status);
    act(() => completion.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe(completionLabel);
    expect(screen.queryByRole('button', { name: /Alterar prioridade/ })).toBeNull();
    expect(patch).not.toHaveBeenCalled();
    view.unmount();
    client.clear();
  },
);

it('identifica a atividade cancelada e reabre pelo mesmo fluxo das concluídas', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const activity = {
    id: 'synthetic-canceled',
    type: 'TASK',
    title: 'Atividade cancelada sintética',
    status: 'CANCELED',
    priority: 0,
    participantIds: [],
    responsibleId: 'synthetic-user',
    createdById: 'synthetic-user',
    matter: null,
    dueDate: null,
    startAt: null,
    endAt: null,
    permissions: { canEdit: true, canDelete: false, canComplete: true },
  } as unknown as Activity;
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <ActivityBulkScope items={[activity]}>
            <ActivityList items={[activity]} onOpen={vi.fn()} />
          </ActivityBulkScope>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(screen.getByText('Cancelada')).toBeTruthy();
  const reopen = screen.getByRole('button', { name: 'Reabrir tarefa' });
  expect(
    reopen.querySelector('[data-activity-completion="CANCELED"]')?.classList.contains('bg-destructive'),
  ).toBe(true);
  fireEvent.click(reopen);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Reabrir' }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith('/activities/synthetic-canceled/reopen'));
  view.unmount();
  client.clear();
});
