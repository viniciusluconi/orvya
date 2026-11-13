import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { MatterActivitiesTab } from './MatterActivitiesTab';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ readOnly: false, canCreateActivity: () => false, can: () => true, feature: () => true }),
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function open(path = '/app/matters/m1/activities') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={[path]}><MatterActivitiesTab matterId="m1" onAdd={vi.fn()} /></MemoryRouter></FeedbackProvider></QueryClientProvider>);
}

it('abre com todas as situações (em aberto, vencidas, concluídas e canceladas)', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({ items: [], total: 0, nextCursor: null } as never);
  open();
  await waitFor(() => expect(get).toHaveBeenCalledWith('/activities', expect.objectContaining({ matterId: 'm1', status: 'ALL' }), expect.anything()));
  const status = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Situação das atividades' });
  expect(status.value).toBe('ALL');
  expect(status.options[0].text).toBe('Todas');
});

it('mantém a situação escolhida no link (ex.: vencidas a partir do resumo do processo)', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({ items: [], total: 0, nextCursor: null } as never);
  open('/app/matters/m1/activities?activityStatus=OVERDUE');
  await waitFor(() => expect(get).toHaveBeenCalledWith('/activities', expect.objectContaining({ status: 'OVERDUE' }), expect.anything()));
});
