import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SecurityTab from './SecurityTab';

const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks(); });

/**
 * A lista mostra só as sessões abertas neste escritório, mas "Encerrar todas" também alcança as dos membros paradas em
 * outro escritório: o botão não depende de haver outra sessão na lista.
 */
it('encerrar todas as sessões fica disponível mesmo quando a lista só tem a sessão atual', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([
    { id: 'a1b2c3d4e5f60718', userId: 'u1', userName: 'Ana Admin', email: 'ana@example.test', ip: '10.0.0.1', userAgent: null, createdAt: '2026-11-15T10:00:00.000Z', lastSeenAt: '2026-11-15T12:00:00.000Z', current: true },
  ] as never);
  const logoutAll = vi.spyOn(api, 'post').mockResolvedValue({ revoked: 2 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  render(<QueryClientProvider client={client}><FeedbackProvider><SecurityTab /></FeedbackProvider></QueryClientProvider>);
  await screen.findByText('Ana Admin');
  const button = screen.getByRole('button', { name: 'Encerrar todas as sessões' }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  const dialog = await screen.findByRole('dialog', { name: 'Encerrar todas as sessões' });
  expect(dialog.textContent).toContain('exceto você nesta sessão');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Encerrar todas' }));
  await waitFor(() => expect(logoutAll).toHaveBeenCalledExactlyOnceWith('/office/security/logout-all'));
});
