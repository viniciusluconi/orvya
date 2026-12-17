import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ContactCaptainCard } from './CaptainCards';
import type { ContactInsights } from './api';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const STATUS = { available: true, ready: true, canUse: true, reason: null, features: { matters: true } };
const EMPTY: ContactInsights = {
  insight: null,
  pending: [
    {
      id: 'a1',
      type: 'DEADLINE',
      title: 'Réplica',
      date: '2026-12-14',
      overdue: true,
      link: '/app/calendar?activity=a1',
    },
  ],
  overdueCharges: [
    { id: 'b1', number: 7, dueDate: '2026-12-06', value: '350.00', link: '/app/financial/bills/b1' },
  ],
};
const GENERATED: ContactInsights = {
  ...EMPTY,
  insight: {
    topics: [
      {
        title: 'Prazo de réplica vencido',
        detail: 'A réplica venceu.',
        action: 'Conferir se a réplica foi protocolada',
        sources: [{ type: 'MATTER', id: 'm1', label: 'Maria x Banco', link: '/app/matters/m1' }],
      },
    ],
    notes: [],
    model: 'x',
    at: '2026-12-16T12:00:00.000Z',
  },
};

function mount(stored: ContactInsights, features = STATUS) {
  vi.spyOn(api, 'get').mockImplementation(((path: string) =>
    Promise.resolve(path === '/captain/status' ? features : stored)) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <ContactCaptainCard contactId="c1" />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('mostra pendências e cobranças antes de gerar e gera os tópicos com fonte clicável', async () => {
  mount(EMPTY);
  expect(await screen.findByText('Réplica')).toBeTruthy();
  expect(screen.getByText('Vencida')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Fatura 7' }).getAttribute('href')).toBe('/app/financial/bills/b1');
  const post = vi.spyOn(api, 'post').mockResolvedValue(GENERATED as never);
  fireEvent.click(screen.getByRole('button', { name: 'Gerar insights do cliente' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/captain/tasks/contacts/c1', {}));
  expect(await screen.findByText('Prazo de réplica vencido')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Maria x Banco' }).getAttribute('href')).toBe('/app/matters/m1');
  expect(screen.getByRole('button', { name: 'Refazer' })).toBeTruthy();
});

it('fica escondido quando o Assistente não tem a funcionalidade', async () => {
  mount(EMPTY, { ...STATUS, features: { matters: false } });
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(screen.queryByText('Réplica')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Gerar insights do cliente' })).toBeNull();
});
