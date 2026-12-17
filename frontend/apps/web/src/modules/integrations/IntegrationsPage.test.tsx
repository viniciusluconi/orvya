import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import IntegrationsPage from './IntegrationsPage';

const access = vi.hoisted(() => ({ financial: false, odsign: false, admin: true }));

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({
    can: (perm: string) =>
      perm === 'financial.access' ? access.financial : perm === 'admin.access' ? access.admin : true,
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
  access.admin = true;
});

/**
 * Sem acesso às configurações (sem as abas acima), o próprio título da seção abre o menu das integrações (desde
 * 17/12/2026 o menu secundário é suspenso, no lugar da coluna de navegação).
 */
async function openMenu(current: string) {
  const name = `Integrações: ${current}`;
  fireEvent.keyDown(await screen.findByRole('button', { name }), { key: 'Enter' });
  // O menu leva o nome do botão que o abre (aria-labelledby do Radix).
  return screen.findByRole('menu', { name });
}

describe('integrações do escritório', () => {
  it('sem acesso ao financeiro, não pede as contas (evita o 403), esconde Cobranças e abre a agenda', async () => {
    access.admin = false;
    const get = renderPage();
    expect(await screen.findByRole('heading', { name: 'Agenda no seu calendário' })).toBeTruthy();
    const nav = await openMenu('Agenda no calendário');
    expect(within(nav).queryByRole('menuitem', { name: /Cobranças/ })).toBeNull();
    expect(within(nav).getByRole('menuitem', { name: 'Agenda no calendário' }).getAttribute('aria-current')).toBe(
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
    access.admin = false;
    renderPage('/app/integrations/odsign');
    expect(await screen.findByRole('heading', { name: 'ODSign (assinatura eletrônica)' })).toBeTruthy();
    expect(await screen.findByText('Só administradores do escritório configuram a integração')).toBeTruthy();
    const nav = await openMenu('ODSign');
    expect(within(nav).getByText('Do escritório')).toBeTruthy();
    expect(within(nav).getByText('Pessoais')).toBeTruthy();
    const items = within(nav).getAllByRole('menuitem');
    expect(items.map((link) => link.textContent)).toEqual(['ODSign', 'Cobranças', 'Agenda no calendário']);
    expect(items.map((link) => link.getAttribute('href'))).toEqual([
      '/app/integrations/odsign',
      '/app/integrations/cobrancas',
      '/app/integrations/agenda',
    ]);
    // A situação da conexão fica ao lado do nome, para leitores de tela também.
    expect(
      (await within(nav).findByRole('menuitem', { name: 'ODSign Conectada' })).getAttribute('aria-current'),
    ).toBe('page');
  });
});
