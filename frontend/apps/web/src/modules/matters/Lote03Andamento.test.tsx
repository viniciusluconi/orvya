import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { setTimeZone } from '@/lib/format';
import { MovementModal } from './MatterSubFormModal';
import type { Movement } from './types';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({ user: { id: 'u1', name: 'Pessoa Teste' }, features: {} }),
  useRefreshMe: () => vi.fn(),
}));
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
  setTimeZone(null);
});

function show(occurredAt: string) {
  const movement = {
    id: 'mv1',
    matterId: 'm1',
    instanceId: null,
    source: 'MANUAL',
    occurredAt,
    contentHtml: '<p>Reunião</p>',
    responsibleId: 'u1',
    responsibleName: 'Pessoa Teste',
    createdByName: 'Pessoa Teste',
    shareWithClient: false,
    permissions: { canEdit: true, canDelete: true },
  } as Movement;
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MovementModal matterId="m1" matterLabel="Processo" movement={movement} onClose={vi.fn()} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it.each([
  ['America/Cuiaba', '2026-12-10T13:00:00.000Z', '10/12/2026 09:00', '10:00'],
  ['America/Noronha', '2026-12-10T13:00:00.000Z', '10/12/2026 11:00', '10:00'],
  ['America/Manaus', '2026-12-10T03:00:00.000Z', '10/12/2026', null],
])(
  'andamento manual não muda de hora nem de dia ao ser salvo em %s',
  async (zone, occurredAt, shown, time) => {
    setTimeZone(zone);
    vi.spyOn(api, 'get').mockResolvedValue([] as never);
    const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
    show(occurredAt);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Data e hora' }).value).toBe(shown);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put.mock.calls[0]?.[1]).toMatchObject({ date: '2026-12-10', time }));
  },
);

it('andamento digitado à meia-noite de Brasília, em outro fuso, não perde a hora nem passa ao dia seguinte', async () => {
  setTimeZone('America/Cuiaba');
  vi.spyOn(api, 'get').mockResolvedValue([] as never);
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  show('2026-12-10T13:00:00.000Z');
  const day = screen.getByRole<HTMLInputElement>('textbox', { name: 'Data e hora' });
  fireEvent.change(day, { target: { value: '101220262300' } });
  expect(day.value).toBe('10/12/2026 23:00');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put.mock.calls[0]?.[1]).toMatchObject({ date: '2026-12-11', time: '00:01' }));
});
