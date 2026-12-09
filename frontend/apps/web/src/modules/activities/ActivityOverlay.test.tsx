import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { combineDateTime } from '@/lib/format';
import { rescheduleActivity } from './api';
import ActivityOverlayHost, { ScheduleButton } from './ActivityOverlay';

// O SSE real não roda no jsdom: o teste guarda o callback do host e entrega os eventos por ele.
const live = vi.hoisted(() => ({ emit: undefined as ((type: string, data: unknown) => void) | undefined }));
vi.mock('@/modules/alerts/live', () => ({
  useLiveEvents: (onEvent: (type: string, data: unknown) => void) => {
    live.emit = onEvent;
  },
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  live.emit = undefined;
  vi.restoreAllMocks();
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

function renderHost() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/workspace']}>
          <ActivityOverlayHost />
          <Where />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

const created = (data: Record<string, unknown>) => act(() => live.emit?.('alert.created', data));
const toastOf = async (title: string) =>
  (await screen.findByText(title)).closest<HTMLElement>('[data-sonner-toast]')!;

it('reagenda a audiência no horário local e só grava ao aplicar', async () => {
  const patch = vi.spyOn(api, 'patch').mockResolvedValue({});
  const activity = {
    type: 'HEARING',
    allDay: false,
    dueDate: '2026-12-02',
    startAt: combineDateTime('2026-12-01', '23:30'),
  } as const;
  render(
    <ScheduleButton
      activity={activity}
      compact
      onPick={(day, hour) => void rescheduleActivity('audiencia', day, hour)}
    />,
  );
  const trigger = screen.getByRole('button', { name: 'Reagendar' });
  fireEvent.click(trigger);
  const hour = await screen.findByLabelText<HTMLInputElement>('Data e hora');
  expect(hour.value).toBe('01/12/2026 23:30');
  expect(screen.getByRole('button', { name: '1 de dezembro de 2026' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  fireEvent.change(hour, { target: { value: '011220261015' } });
  fireEvent.keyDown(hour, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Reagendar' })).toBeNull());
  expect(patch).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  const reopened = await screen.findByLabelText<HTMLInputElement>('Data e hora');
  expect(reopened.value).toBe('01/12/2026 23:30');
  fireEvent.click(screen.getByRole('button', { name: '3 de dezembro de 2026' }));
  fireEvent.change(reopened, { target: { value: '031220262245' } });
  expect(patch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
  expect(patch).toHaveBeenCalledExactlyOnceWith('/activities/audiencia/quick', {
    startAt: combineDateTime('2026-12-03', '22:45'),
  });
});

it('não mostra aviso na tela para andamentos recebidos, que ficam só nas notificações', async () => {
  renderHost();
  created({
    id: 'a1',
    category: 'MOVEMENT',
    title: '3 novos andamentos recebidos',
    link: '/app/alerts',
    matterId: 'm1',
  });
  created({
    id: 'a2',
    category: 'MOVEMENT',
    title: 'Novo andamento recebido',
    link: '/app/alerts',
    matterId: 'm2',
  });
  // Um aviso que aparece depois prova que os anteriores já teriam sido desenhados.
  created({
    id: 'a3',
    category: 'PUBLICATION',
    title: '1 nova publicação recebida',
    link: '/app/publications',
  });
  expect(await toastOf('1 nova publicação recebida')).toBeTruthy();
  expect(screen.queryByText('3 novos andamentos recebidos')).toBeNull();
  expect(screen.queryByText('Novo andamento recebido')).toBeNull();
});

it('mantém o aviso na tela, com o botão Ver, para as demais notificações', async () => {
  renderHost();
  created({
    id: 'a1',
    category: 'PUBLICATION',
    title: '1 nova publicação recebida',
    link: '/app/publications',
  });
  // Os processos encontrados pela OAB usam a categoria de andamentos, mas não trazem andamento.
  const oab = '/app/lawsuit-search/results?tab=oab&search=s1';
  created({
    id: 'a2',
    category: 'MOVEMENT',
    title: '2 novo(s) processo(s) encontrado(s) pela OAB',
    link: oab,
  });
  fireEvent.click(
    within(await toastOf('2 novo(s) processo(s) encontrado(s) pela OAB')).getByRole('button', {
      name: 'Ver',
    }),
  );
  expect(screen.getByTestId('where').textContent).toBe(oab);
  fireEvent.click(within(await toastOf('1 nova publicação recebida')).getByRole('button', { name: 'Ver' }));
  expect(screen.getByTestId('where').textContent).toBe('/app/publications');
});
