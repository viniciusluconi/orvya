import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { AdMeasurementCard } from './AdMeasurementCard';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  vi.restoreAllMocks();
});

it('registra a oposição à medição de anúncios', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ adMeasurementOptOut: false, since: null } as never);
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ adMeasurementOptOut: true, since: '2026-11-18T12:00:00.000Z' } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <AdMeasurementCard />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole('checkbox', { name: 'Não usar meus dados na medição de anúncios' }),
  );
  await waitFor(() => expect(put).toHaveBeenCalledWith('/me/privacy', { adMeasurementOptOut: true }));
  expect(await screen.findByText(/Escolha registrada em/)).toBeTruthy();
});
