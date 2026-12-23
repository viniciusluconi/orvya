import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { useCardPreference } from './useCardPreference';

/** O servidor: soma as chaves novas às antigas, como o `PUT /me/preferences`. */
const server = vi.hoisted(() => ({ config: {} as Record<string, boolean> }));
vi.mock('@/lib/auth', () => ({
  ME_KEY: ['auth', 'me'],
  useMe: () => ({ user: { id: 'u' }, preferences: { widgetsConfig: server.config } }),
}));
beforeEach(() => {
  server.config = { showNumbersWidget: true };
  vi.spyOn(api, 'put').mockImplementation((async (_path: string, body: { widgetsConfig: object }) => {
    server.config = { ...server.config, ...body.widgetsConfig };
    return {};
  }) as typeof api.put);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const open = () =>
  renderHook(() => useCardPreference('card_matters', ['open', 'closed'] as const, 'open', 'local'), {
    wrapper,
  });

it('a escolha feita num computador vale em outro', async () => {
  const first = open();
  expect(first.result.current[0]).toBe('open');
  act(() => first.result.current[1]('closed'));
  expect(first.result.current[0]).toBe('closed');
  await waitFor(() => expect(server.config.home_pref_card_matters_closed).toBe(true));
  expect(server.config).toMatchObject({ showNumbersWidget: true, home_pref_card_matters_open: false });
  first.unmount();
  localStorage.clear();
  expect(open().result.current[0]).toBe('closed');
});

it('trocas seguidas terminam na última escolha', async () => {
  const { result } = open();
  act(() => result.current[1]('closed'));
  act(() => result.current[1]('open'));
  act(() => result.current[1]('closed'));
  await waitFor(() => expect(server.config.home_pref_card_matters_closed).toBe(true));
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
  expect(server.config.home_pref_card_matters_open).toBe(false);
});

it('leva para a conta o que estava só no navegador, sem passar por cima do que ela já tem', async () => {
  localStorage.setItem('local', 'closed');
  open();
  await waitFor(() => expect(server.config.home_pref_card_matters_closed).toBe(true));
  cleanup();
  server.config = { home_pref_card_matters_open: true };
  expect(open().result.current[0]).toBe('open');
  expect(api.put).toHaveBeenCalledTimes(1);
});
