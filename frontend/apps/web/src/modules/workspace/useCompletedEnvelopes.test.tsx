import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { useCompletedEnvelopes, weekStartIso } from './useCompletedEnvelopes';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('card Assinaturas eletrônicas', () => {
  it('a semana começa no domingo, como a agenda', () => {
    expect(weekStartIso('2026-11-12')).toBe('2026-11-08');
    expect(weekStartIso('2026-11-08')).toBe('2026-11-08');
    expect(weekStartIso('2026-11-14')).toBe('2026-11-08');
  });

  it('conta os concluídos de hoje e da semana pela data de conclusão, no fuso do usuário, seguindo as páginas', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-12T15:00:00Z'));
    const get = vi.spyOn(api, 'get').mockImplementation(async (_path, query) => {
      if (!(query as { cursor?: string }).cursor) {
        return {
          items: [
            { completedAt: '2026-11-12T13:30:00Z' },
            { completedAt: '2026-11-09T12:00:00Z' },
            { completedAt: null },
          ],
          nextCursor: '100',
        } as never;
      }
      return {
        items: [{ completedAt: '2026-11-08T03:30:00Z' }, { completedAt: '2026-11-08T02:30:00Z' }],
        nextCursor: null,
      } as never;
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useCompletedEnvelopes(true), { wrapper });
    await waitFor(() => expect(result.current.data).toBeTruthy());
    // 08/11 03:30 UTC é domingo 00:30 em Brasília (entra na semana); 02:30 UTC ainda é sábado (fica de fora).
    expect(result.current.data).toEqual({ today: 1, week: 3 });
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledWith(
      '/odsign/envelopes',
      expect.objectContaining({ folder: 'completed', period: '7d', limit: 100 }),
      expect.anything(),
    );
  });
});
