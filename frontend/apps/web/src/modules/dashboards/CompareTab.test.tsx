import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { CompareTab, variationFor, variationText, type CompareData } from './CompareTab';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const zero = { current: 0, previous: 0 };
const DATA: CompareData = {
  period: { from: '2026-11-01', to: '2026-11-10', days: 10 },
  previous: { from: '2026-10-22', to: '2026-10-31' },
  metrics: [
    { key: 'activitiesDone', label: 'Atividades concluídas', current: 3, previous: 1, variation: 200 },
    { key: 'deadlinesDone', label: 'Prazos cumpridos', current: 1, previous: 0, variation: null },
  ],
  rows: [
    {
      key: 'u1',
      name: 'Ana Souza',
      values: {
        activitiesDone: { current: 2, previous: 1 },
        deadlinesDone: { current: 1, previous: 0 },
        activitiesCreated: zero,
        mattersCreated: zero,
        mattersClosed: zero,
        movements: zero,
        consultationsCreated: zero,
      },
    },
  ],
};

it('mostra os indicadores com a variação, a tabela por responsável e exporta', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue(DATA as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <CompareTab />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('+200%')).toBeTruthy();
  expect(screen.getAllByText('sem base').length).toBeGreaterThan(0);
  expect(screen.getByText('Ana Souza')).toBeTruthy();
  expect(get).toHaveBeenCalledWith(
    '/dashboards/compare',
    expect.objectContaining({ from: expect.stringMatching(/^\d{4}-\d{2}-01$/) }),
    expect.anything(),
  );
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined as never);
  fireEvent.click(screen.getByRole('button', { name: 'Exportar' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'CSV' }));
  await waitFor(() =>
    expect(download).toHaveBeenCalledWith(
      '/dashboards/compare/export',
      expect.objectContaining({ format: 'csv' }),
      'comparativo.csv',
    ),
  );
});

it('calcula a variação como o servidor', () => {
  expect([variationFor(3, 1), variationFor(0, 2), variationFor(0, 0), variationFor(2, 0)]).toEqual([
    200,
    -100,
    0,
    null,
  ]);
  expect([variationText(12.5), variationText(-3), variationText(null)]).toEqual([
    '+12,5%',
    '-3%',
    'sem base',
  ]);
});
