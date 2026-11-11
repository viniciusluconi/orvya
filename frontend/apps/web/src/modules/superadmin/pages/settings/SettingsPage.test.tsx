import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, Link, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { NavigationCoordinator } from '@/app/NavigationCoordinator';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import SettingsPage from './SettingsPage';

const me = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/auth', () => ({ useMe: () => me.current }));
me.current = fixtures.me;
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); me.current = fixtures.me; });

function renderPage(entry = '/superadmin/settings', settings: Record<string, unknown> = fixtures.settings) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/superadmin/settings') return settings as never;
    if (path === '/superadmin/options/plans') return fixtures.plans as never;
    if (path === '/superadmin/notices') return [] as never;
    throw new Error(`GET inesperado: ${path}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const router = createMemoryRouter([{ element: <NavigationCoordinator />, children: [
    { path: '/superadmin/settings', element: <><SettingsPage /><Link to="/other">Outra página</Link></> },
    { path: '/superadmin/billing', element: <p>Cobranças aberta</p> },
    { path: '/other', element: <p>Outra página aberta</p> },
  ] }], { initialEntries: [entry] });
  render(<QueryClientProvider client={client}><FeedbackProvider><RouterProvider router={router} /></FeedbackProvider></QueryClientProvider>);
  return router;
}

const tabs = () => within(screen.getByRole('navigation', { name: 'Seções de configuração' }));
const EMAIL = 'E-mail de contato da plataforma';

describe('configurações do Super Admin', () => {
  it('organiza as seções em abas e não traz as regras de cobrança', async () => {
    renderPage();
    await screen.findByRole('textbox', { name: EMAIL });
    expect(tabs().getAllByRole('button').map((tab) => tab.textContent)).toEqual(['Identidade', 'Cadastro e avaliação', 'Segurança', 'Comunicação', 'Manutenção', 'Servidor']);
    expect(tabs().getByRole('button', { name: 'Identidade' }).getAttribute('aria-current')).toBe('page');
    // Multa, juros e vencimentos ficam em Cobranças › Inadimplência.
    expect(screen.queryByRole('textbox', { name: 'Dias até o 1º vencimento' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Multa por atraso (%)' })).toBeNull();
  });

  it('preserva alterações ao trocar de aba e ainda confirma a saída da página', async () => {
    const router = renderPage();
    fireEvent.change(await screen.findByRole('textbox', { name: EMAIL }), { target: { value: 'rascunho@example.test' } });
    fireEvent.click(tabs().getByRole('button', { name: 'Cadastro e avaliação' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(router.state.location.search).toBe('?tab=signup');
    expect(tabs().getByRole('button', { name: 'Cadastro e avaliação' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('textbox', { name: EMAIL })).toBeNull();
    fireEvent.click(tabs().getByRole('button', { name: 'Identidade' }));
    expect(screen.getByRole('textbox', { name: EMAIL })).toHaveProperty('value', 'rascunho@example.test');
    fireEvent.click(screen.getByRole('link', { name: 'Outra página' }));
    await screen.findByRole('dialog', { name: 'Descartar alterações?' });
    expect(screen.queryByText('Outra página aberta')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar editando' }));
    expect(router.state.location.pathname).toBe('/superadmin/settings');
  });

  it('mantém os links antigos das seções e abre sua aba correspondente', async () => {
    renderPage('/superadmin/settings#setting-retention');
    await screen.findByRole('textbox', { name: 'Histórico de alterações (dias, 180–3650)' });
    expect(tabs().getByRole('button', { name: 'Segurança' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('textbox', { name: EMAIL })).toBeNull();
    cleanup();
    renderPage('/superadmin/settings?tab=general');
    await screen.findByRole('textbox', { name: EMAIL });
    expect(tabs().getByRole('button', { name: 'Identidade' }).getAttribute('aria-current')).toBe('page');
  });

  it('abre os avisos aos escritórios na aba Comunicação', async () => {
    renderPage('/superadmin/settings?tab=communication');
    const region = await screen.findByRole('region', { name: 'Comunicação' });
    expect(await within(region).findByRole('button', { name: 'Novo aviso' })).toBeTruthy();
    expect(await within(region).findByText('Nenhum aviso cadastrado.')).toBeTruthy();
    expect(tabs().getByRole('button', { name: 'Comunicação' }).getAttribute('aria-current')).toBe('page');
  });

  it('leva o endereço antigo das regras de cobrança para Cobranças › Inadimplência', async () => {
    const router = renderPage('/superadmin/settings?tab=billing');
    await screen.findByText('Cobranças aberta');
    expect(`${router.state.location.pathname}${router.state.location.search}`).toBe('/superadmin/billing?tab=dunning&section=policy');
  });

  it('mostra só as seções liberadas pela API e avisa quando não há nenhuma', async () => {
    me.current = { ...fixtures.me, user: { ...fixtures.me.user, platformAreas: ['BILLING'], isPrimarySuperAdmin: false } };
    renderPage('/superadmin/settings', { 'billing.general': fixtures.settings['billing.general'] });
    expect(await screen.findByText('Seu acesso não inclui configurações.')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Seções de configuração' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Novo aviso' })).toBeNull();
  });
});
