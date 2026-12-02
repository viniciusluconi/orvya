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

/** As seções ficam nas abas do design system (`Tabs` de @orvya/ui): a aba aberta é a selecionada. */
const tabs = () => within(screen.getByRole('tablist', { name: 'Seções de configuração' }));
const selected = (name: string) => tabs().getByRole('tab', { name }).getAttribute('aria-selected');
const EMAIL = 'E-mail de contato';

describe('configurações do Super Admin', () => {
  it('organiza as seções em abas, sem Servidor e sem as regras de cobrança', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Cadastro de escritórios' });
    expect(tabs().getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Cadastro', 'Comunicação', 'Segurança', 'Manutenção', 'Equipe Superadmin']);
    expect(selected('Cadastro')).toBe('true');
    // Cadastro, teste grátis e a busca pela OAB do site ficam juntos na aba Cadastro.
    expect(screen.getByRole('heading', { name: 'Busca pela OAB no site' })).toBeTruthy();
    // Multa, juros e vencimentos ficam em Cobranças › Regras, a um clique do subtítulo.
    expect(screen.queryByRole('textbox', { name: 'Dias até o 1º vencimento' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Multa por atraso (%)' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Cobranças › Regras' }).getAttribute('href')).toBe('/superadmin/billing?tab=rules');
  });

  it('preserva alterações ao trocar de aba e ainda confirma a saída da página', async () => {
    const router = renderPage('/superadmin/settings?tab=communication');
    fireEvent.change(await screen.findByRole('textbox', { name: EMAIL }), { target: { value: 'rascunho@example.test' } });
    fireEvent.click(tabs().getByRole('tab', { name: 'Segurança' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(router.state.location.search).toBe('?tab=security');
    expect(selected('Segurança')).toBe('true');
    expect(screen.queryByRole('textbox', { name: EMAIL })).toBeNull();
    fireEvent.click(tabs().getByRole('tab', { name: 'Comunicação' }));
    expect(screen.getByRole('textbox', { name: EMAIL })).toHaveProperty('value', 'rascunho@example.test');
    fireEvent.click(screen.getByRole('link', { name: 'Outra página' }));
    await screen.findByRole('dialog', { name: 'Descartar alterações?' });
    expect(screen.queryByText('Outra página aberta')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar editando' }));
    expect(router.state.location.pathname).toBe('/superadmin/settings');
  });

  it('mantém os links antigos das seções e abre sua aba correspondente', async () => {
    renderPage('/superadmin/settings#setting-retention');
    await screen.findByRole('textbox', { name: 'Histórico de alterações' });
    expect(selected('Segurança')).toBe('true');
    for (const [old, tab] of [['identity', 'Comunicação'], ['general', 'Cadastro'], ['signup', 'Cadastro'], ['server', 'Cadastro']]) {
      cleanup();
      renderPage(`/superadmin/settings?tab=${old}`);
      // A aba aparece quando as seções chegam da API (antes, só Comunicação e Equipe).
      await screen.findByRole('tab', { name: tab });
      expect(selected(tab), old).toBe('true');
    }
  });

  it('reúne na aba Comunicação os avisos, o contato e a Central de ajuda, sem as notícias públicas', async () => {
    renderPage('/superadmin/settings?tab=support');
    const region = await screen.findByRole('region', { name: 'Comunicação' });
    expect(await within(region).findByRole('button', { name: 'Adicionar aviso' })).toBeTruthy();
    expect(within(region).queryByRole('button', { name: 'Adicionar notícia' })).toBeNull();
    expect(await within(region).findByText('Nenhum aviso cadastrado')).toBeTruthy();
    expect(within(region).getByRole('heading', { name: 'Contato da plataforma' })).toBeTruthy();
    expect(within(region).getByRole('heading', { name: 'Vídeos da Central de ajuda' })).toBeTruthy();
    expect(selected('Comunicação')).toBe('true');
  });

  it('leva o endereço antigo das regras de cobrança para Cobranças › Regras', async () => {
    const router = renderPage('/superadmin/settings?tab=billing');
    await screen.findByText('Cobranças aberta');
    expect(`${router.state.location.pathname}${router.state.location.search}`).toBe('/superadmin/billing?tab=rules');
  });

  it('mostra só as seções liberadas pela API e avisa quando não há nenhuma', async () => {
    me.current = { ...fixtures.me, user: { ...fixtures.me.user, platformAreas: ['BILLING'], isPrimarySuperAdmin: false } };
    renderPage('/superadmin/settings', { 'billing.general': fixtures.settings['billing.general'] });
    expect(await screen.findByText('Seu acesso não inclui configurações')).toBeTruthy();
    expect(screen.queryByRole('tablist', { name: 'Seções de configuração' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Adicionar aviso' })).toBeNull();
  });
});
