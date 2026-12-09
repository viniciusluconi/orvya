import { FeedbackProvider, draftRegistry, useDraftGuard } from '@orvya/ui';
import { sessionContext } from './sessionContext';
import { act, cleanup, render, screen, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { AuthProvider, clearSessionData, ME_KEY, type Me, useMeQuery, useSignOut } from './auth';

afterEach(() => {
  cleanup();
  sessionContext.accept(null);
  vi.restoreAllMocks();
});

const me = (userId: string, tenantId: string) =>
  ({
    user: { id: userId },
    tenant: { id: tenantId },
    sessionKind: 'APP',
    membership: null,
    impersonation: null,
  }) as Me;
const wrapper =
  (client: QueryClient) =>
  ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

describe('cache de sessão', () => {
  it('troca de escritório descarta dados do escritório anterior', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(ME_KEY, me('user', 'a'));
    client.setQueryData(['contacts'], { items: [{ name: 'Contato sigiloso de A' }] });
    vi.spyOn(api, 'get').mockResolvedValue(me('user', 'b'));
    const hook = renderHook(() => useMeQuery(), { wrapper: wrapper(client) });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ME_KEY });
    });
    await waitFor(() => expect(hook.result.current.data?.tenant?.id).toBe('b'));
    expect(client.getQueryData(['contacts'])).toBeUndefined();
    client.clear();
  });

  it('logout remove dados financeiros e deixa /auth/me sem usuário', async () => {
    const client = new QueryClient();
    client.setQueryData(ME_KEY, me('user', 'a'));
    client.setQueryData(['financial', 'entries'], { value: '1000.00' });
    client.setQueryData(['auth', 'sessions'], [{ ip: '192.0.2.1' }]);
    vi.spyOn(api, 'post').mockResolvedValue(undefined);
    const hook = renderHook(() => useSignOut(), { wrapper: wrapper(client) });
    await act(async () => {
      await hook.result.current();
    });
    expect(client.getQueryData(ME_KEY)).toBeNull();
    expect(client.getQueryData(['financial', 'entries'])).toBeUndefined();
    expect(client.getQueryData(['auth', 'sessions'])).toBeUndefined();
    client.clear();
  });

  it('redução de áreas descarta dados da sessão com acesso anterior', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const previous = me('admin', 'a');
    previous.user.platformAreas = ['CLIENTS', 'BILLING'];
    const reduced = { ...previous, user: { ...previous.user, platformAreas: ['CLIENTS'] as const } };
    client.setQueryData(ME_KEY, previous);
    client.setQueryData(['sa', 'invoices'], { value: '1000.00' });
    vi.spyOn(api, 'get').mockResolvedValue(reduced);
    const hook = renderHook(() => useMeQuery(), { wrapper: wrapper(client) });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ME_KEY });
    });
    await waitFor(() => expect(hook.result.current.data?.user.platformAreas).toEqual(['CLIENTS']));
    expect(client.getQueryData(['sa', 'invoices'])).toBeUndefined();
    client.clear();
  });

  it('cancela consultas pendentes para impedir a reposição do cache anterior', async () => {
    const client = new QueryClient();
    let signal: AbortSignal | undefined;
    const request = client
      .fetchQuery({
        queryKey: ['contacts'],
        queryFn: (ctx) => {
          signal = ctx.signal;
          return new Promise(() => undefined);
        },
      })
      .catch(() => undefined);
    await clearSessionData(client);
    expect(signal?.aborted).toBe(true);
    expect(client.getQueryCache().getAll()).toHaveLength(0);
    await request;
    client.clear();
  });
});

it('não confirma logout quando o servidor falha e permite tentar novamente', async () => {
  const client = new QueryClient();
  client.setQueryData(ME_KEY, me('user', 'a'));
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined);
  const hook = renderHook(() => useSignOut(), { wrapper: wrapper(client) });
  await act(async () => {
    await expect(hook.result.current()).rejects.toThrow('offline');
  });
  expect(client.getQueryData(ME_KEY)).toEqual(me('user', 'a'));
  await act(async () => {
    await hook.result.current();
  });
  expect(post).toHaveBeenCalledTimes(2);
  expect(client.getQueryData(ME_KEY)).toBeNull();
  client.clear();
});

it('mantém a edição bloqueada em outro escritório e recupera a mesma identidade mesmo com dados iguais', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const original = me('synthetic-user', 'office-a');
  const get = vi.spyOn(api, 'get').mockResolvedValue(original);
  function Editor() {
    useDraftGuard(true);
    return <input aria-label="Edição sintética" defaultValue="Rascunho sintético" />;
  }
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <AuthProvider fallback={<p>Login</p>}>
          <Editor />
        </AuthProvider>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('textbox', { name: 'Edição sintética' });
  await waitFor(() => expect(sessionContext.identity()).toContain('office-a'));
  get.mockResolvedValue(me('synthetic-user', 'office-b'));
  await act(async () => {
    await client.invalidateQueries({ queryKey: ME_KEY });
  });
  await screen.findByRole('dialog', { name: 'O contexto da sessão mudou' });
  expect(client.getQueryData<Me>(ME_KEY)?.tenant?.id).toBe('office-a');
  expect(sessionContext.identity()).toContain('office-a');
  get.mockResolvedValue(original);
  await act(async () => {
    await client.invalidateQueries({ queryKey: ME_KEY });
  });
  await waitFor(() => expect(sessionContext.snapshot()).toBeNull());
  expect((screen.getByRole('textbox', { name: 'Edição sintética' }) as HTMLInputElement).value).toBe(
    'Rascunho sintético',
  );
  cleanup();
  client.clear();
});

it('preserva a proteção do rascunho se sair falhar e só a libera após sucesso', async () => {
  const client = new QueryClient();
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined);
  const hook = renderHook(
    () => {
      useDraftGuard(true);
      return useSignOut();
    },
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <FeedbackProvider>{children}</FeedbackProvider>
        </QueryClientProvider>
      ),
    },
  );
  expect(draftRegistry.snapshot()).toBe(true);
  await act(async () => {
    await expect(hook.result.current()).rejects.toThrow('offline');
  });
  expect(draftRegistry.snapshot()).toBe(true);
  await act(async () => {
    await hook.result.current();
  });
  expect(post).toHaveBeenCalledTimes(2);
  expect(draftRegistry.snapshot()).toBe(false);
  client.clear();
});
