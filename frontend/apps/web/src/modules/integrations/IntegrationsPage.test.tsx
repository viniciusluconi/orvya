import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import IntegrationsPage from './IntegrationsPage';

const access = vi.hoisted(() => ({ financial: false, odsign: false }));

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({
    can: (perm: string) => perm !== 'financial.access' || access.financial,
    feature: () => true,
    planFeature: () => true,
    readOnly: false,
  }),
  useMe: () => ({
    user: { id: 'u1', name: 'Pessoa', google: null, platformRole: 'NONE' },
    tenant: { id: 't1', name: 'Escritório' },
    membership: { profile: 'COLLABORATOR' },
    features: { odsign: access.odsign },
  }),
}));

const account = {
  id: 'a1',
  name: 'Conta principal',
  isActive: true,
  chargeEnabled: false,
  chargeStatus: null,
  chargeProvider: null,
};

function renderPage(path = '/app/integrations', accounts: unknown[] = []) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/public/settings') return { googleLoginEnabled: false } as never;
    if (url === '/financial/accounts') return accounts as never;
    if (url === '/odsign/connection') return { connected: true, status: 'ACTIVE', canManage: false } as never;
    if (url === '/me/preferences') return { timezone: 'America/Sao_Paulo' } as never;
    if (url === '/me/ical-url')
      return {
        url: 'https://app.orvya.test/ical/abc',
        webcalUrl: 'webcal://app.orvya.test/ical/abc',
      } as never;
    return [] as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/app/integrations', element: <IntegrationsPage /> },
      { path: '/app/integrations/:item', element: <IntegrationsPage /> },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return get;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  access.financial = false;
  access.odsign = false;
});

describe('integrações do escritório', () => {
  it('sem acesso ao financeiro, não pede as contas (evita o 403), esconde Cobranças e abre a agenda', async () => {
    const get = renderPage();
    const nav = await screen.findByRole('navigation', { name: 'Integrações' });
    expect(within(nav).queryByRole('link', { name: /Cobranças/ })).toBeNull();
    expect(await screen.findByRole('heading', { name: 'Agenda no seu calendário' })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: 'Agenda no calendário' }).getAttribute('aria-current')).toBe(
      'page',
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(get.mock.calls.map(([path]) => path)).toContain('/public/settings');
    expect(get.mock.calls.map(([path]) => path)).not.toContain('/financial/accounts');
  });

  it('com acesso ao financeiro, Cobranças abre direto o credenciamento da conta, sem passar por um card', async () => {
    access.financial = true;
    const get = renderPage('/app/integrations', [account]);
    expect(await screen.findByRole('heading', { name: 'Cobranças (Asaas ou Efí Bank)' })).toBeTruthy();
    expect((await screen.findAllByText('Conta principal')).length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(get.mock.calls.map(([path]) => path)).toContain('/financial/accounts/a1/charge-provider'),
    );
  });

  it('separa as do escritório das pessoais e o endereço de cada item abre as configurações dele', async () => {
    access.financial = true;
    access.odsign = true;
    renderPage('/app/integrations/odsign');
    const nav = await screen.findByRole('navigation', { name: 'Integrações' });
    expect(within(nav).getByText('Do escritório')).toBeTruthy();
    expect(within(nav).getByText('Pessoais')).toBeTruthy();
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['ODSign', 'Cobranças', 'Agenda no calendário']);
    expect(await screen.findByRole('heading', { name: 'ODSign (assinatura eletrônica)' })).toBeTruthy();
    expect(await screen.findByText('Só administradores do escritório configuram a integração')).toBeTruthy();
    // A situação da conexão fica ao lado do nome, para leitores de tela também.
    expect(within(nav).getByRole('link', { name: 'ODSign Conectada' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });
});
