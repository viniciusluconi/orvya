import { Suspense } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_NAV } from '@/layouts/superAdminNav';
import { routes } from './routes';

// As páginas são substituídas por marcadores: aqui importa só qual rota abre e para onde cada endereço leva.
vi.mock('./pages/DashboardPage', () => ({ default: () => 'Página: Painel' }));
vi.mock('./pages/accounts/AccountsPage', () => ({ default: () => 'Página: Contas e usuários' }));
vi.mock('./pages/accounts/OfficeDetailPage', () => ({ default: () => 'Página: Escritório' }));
vi.mock('./pages/UserDetailPage', () => ({ default: () => 'Página: Usuário' }));
vi.mock('./pages/support/SupportPage', () => ({ default: () => 'Página: Atendimento' }));
vi.mock('./pages/captain/CaptainPage', () => ({ default: () => 'Página: Amicus' }));
vi.mock('./pages/captain/AssistantEditPage', () => ({ default: () => 'Página: Assistente do Amicus' }));
vi.mock('./pages/mail/MailPage', () => ({ default: () => 'Página: E-mail' }));
vi.mock('./pages/plans/PlansPage', () => ({ default: () => 'Página: Planos' }));
vi.mock('./pages/billing/BillingPage', () => ({ default: () => 'Página: Cobranças' }));
vi.mock('./pages/InvoiceDetailPage', () => ({ default: () => 'Página: Fatura' }));
vi.mock('./pages/repository/RepositoryPage', () => ({ default: () => 'Página: Repositório' }));
vi.mock('./pages/acquisition/AcquisitionPage', () => ({ default: () => 'Página: Aquisição' }));
vi.mock('./pages/acquisition/AcquisitionLayout', async () => { const { Outlet } = await import('react-router-dom'); return { default: () => <Outlet /> }; });
vi.mock('./pages/acquisition/ConversionsPage', () => ({ default: () => 'Página: Conversões' }));
vi.mock('./pages/integrations/IntegrationsOverviewPage', () => ({ default: () => 'Página: Integrações' }));
vi.mock('./pages/integrations/IntegrationDetailPage', () => ({ default: () => 'Página: Integração' }));
vi.mock('./pages/integrations/IndicesIntegrationPage', () => ({ default: () => 'Página: Índices' }));
vi.mock('./pages/activity/ActivityPage', () => ({ default: () => 'Página: Atividades' }));
vi.mock('./pages/settings/SettingsPage', () => ({ default: () => 'Página: Configurações' }));
vi.mock('./pages/ProfilePage', () => ({ default: () => 'Página: Perfil' }));
vi.mock('@/pages/NotFoundPage', () => ({ default: () => 'Página não encontrada' }));
vi.mock('./searchApi/Layout', async () => {
  const { createElement, Fragment } = await import('react');
  const { Outlet: Children } = await import('react-router-dom');
  return { default: () => createElement(Fragment, null, 'Consultas judiciais › ', createElement(Children)) };
});
vi.mock('./searchApi/BoardPage', () => ({ default: () => 'Página: Visão geral das consultas' }));
vi.mock('./searchApi/OverviewPage', () => ({ default: () => 'Página: Tribunais' }));
vi.mock('./searchApi/CourtPage', () => ({ default: () => 'Página: Tribunal' }));
vi.mock('./searchApi/SourcePage', () => ({ default: () => 'Página: Fonte' }));
vi.mock('./searchApi/CaptchaPage', () => ({ default: () => 'Página: 2Captcha' }));
vi.mock('./searchApi/CredentialsPage', () => ({ default: () => 'Página: Credenciais' }));
vi.mock('./searchApi/CoveragePage', () => ({ default: () => 'Página: Cobertura' }));

afterEach(cleanup);

function open(entry: string) {
  const router = createMemoryRouter([{ path: '/superadmin', element: <Suspense fallback={<p>Carregando…</p>}><Outlet /></Suspense>, children: routes }], { initialEntries: [entry] });
  render(<RouterProvider router={router} />);
  return router;
}

const where = (router: ReturnType<typeof open>) => `${router.state.location.pathname}${router.state.location.search}${router.state.location.hash}`;

describe('rotas do Super Admin', () => {
  it('cada destino do menu abre a própria página, sem redirecionar', async () => {
    const pages: Record<string, string> = {
      Painel: 'Página: Painel', 'Contas e usuários': 'Página: Contas e usuários', Aquisição: 'Página: Aquisição', Atendimento: 'Página: Atendimento', Amicus: 'Página: Amicus', 'E-mail': 'Página: E-mail', Planos: 'Página: Planos', Cobranças: 'Página: Cobranças',
      Integrações: 'Página: Integrações', 'Repositório': 'Página: Repositório', Atividades: 'Página: Atividades', Configurações: 'Página: Configurações',
    };
    for (const item of ADMIN_NAV) {
      const router = open(item.to);
      expect(await screen.findByText(pages[item.label]), item.to).toBeTruthy();
      expect(where(router)).toBe(item.to);
      cleanup();
    }
  });

  it.each([
    ['/superadmin/integrations/whatsapp?tab=templates#lista', '/superadmin/support/whatsapp?tab=templates#lista', 'Página: Integração'],
    ['/superadmin/integrations/ads-conversions', '/superadmin/acquisition/conversions', 'Página: Conversões'],
    ['/superadmin/integrations/github', '/superadmin/repository', 'Página: Repositório'],
    ['/superadmin/reviews?tab=history', '/superadmin/repository', 'Página: Repositório'],
    ['/superadmin/tenants', '/superadmin/accounts', 'Página: Contas e usuários'],
    ['/superadmin/tenants?status=TRIAL', '/superadmin/accounts?status=TRIAL', 'Página: Contas e usuários'],
    ['/superadmin/tenants/new', '/superadmin/accounts?new=office', 'Página: Contas e usuários'],
    ['/superadmin/tenants/t1', '/superadmin/accounts/offices/t1', 'Página: Escritório'],
    ['/superadmin/tenants/t1/limits', '/superadmin/accounts/offices/t1?tab=plan', 'Página: Escritório'],
    ['/superadmin/tenants/t1/audit', '/superadmin/accounts/offices/t1?tab=activity', 'Página: Escritório'],
    ['/superadmin/users', '/superadmin/accounts?tab=users', 'Página: Contas e usuários'],
    ['/superadmin/users/u1?tab=sessions', '/superadmin/accounts/users/u1?tab=sessions', 'Página: Usuário'],
    ['/superadmin/limits', '/superadmin/accounts', 'Página: Contas e usuários'],
    ['/superadmin/admins', '/superadmin/settings?tab=team', 'Página: Configurações'],
    ['/superadmin/team', '/superadmin/settings?tab=team', 'Página: Configurações'],
    ['/superadmin/coupons', '/superadmin/plans?tab=coupons', 'Página: Planos'],
    ['/superadmin/coupons?q=promo#lista', '/superadmin/plans?tab=coupons&q=promo#lista', 'Página: Planos'],
    ['/superadmin/plans/new', '/superadmin/plans?edit=new', 'Página: Planos'],
    ['/superadmin/plans/p1', '/superadmin/plans?edit=p1', 'Página: Planos'],
    ['/superadmin/subscriptions', '/superadmin/billing?tab=subscriptions', 'Página: Cobranças'],
    ['/superadmin/invoices', '/superadmin/billing', 'Página: Cobranças'],
    ['/superadmin/invoices/i1', '/superadmin/billing/invoices/i1', 'Página: Fatura'],
    ['/superadmin/dunning', '/superadmin/billing?tab=dunning', 'Página: Cobranças'],
    ['/superadmin/billing/webhooks', '/superadmin/billing?tab=reconciliation&section=webhooks', 'Página: Cobranças'],
    ['/superadmin/billing/metrics', '/superadmin/billing?tab=results', 'Página: Cobranças'],
    ['/superadmin/audit', '/superadmin/activity', 'Página: Atividades'],
    ['/superadmin/feature-flags', '/superadmin/plans?tab=functions', 'Página: Planos'],
    ['/superadmin/features?q=chave', '/superadmin/plans?tab=functions&q=chave', 'Página: Planos'],
    ['/superadmin/notices', '/superadmin/settings?tab=communication', 'Página: Configurações'],
    ['/superadmin/api-buscas', '/superadmin/integrations/courts', 'Página: Visão geral das consultas'],
    ['/superadmin/integrations/courts/tribunais', '/superadmin/integrations/courts/estaduais', 'Página: Tribunais'],
    ['/superadmin/api-buscas/djen', '/superadmin/integrations/courts/djen', 'Página: Fonte'],
    ['/superadmin/api-buscas/tribunais/tjsp', '/superadmin/integrations/courts/tribunais/tjsp', 'Página: Tribunal'],
    ['/superadmin/system', '/superadmin', 'Página: Painel'],
  ])('redireciona o endereço antigo %s para %s', async (from, to, page) => {
    const router = open(from);
    expect(await screen.findByText(page, { exact: false })).toBeTruthy();
    expect(where(router)).toBe(to);
  });

  it.each([
    '/superadmin/ops',
    '/superadmin/ops/servers/s1',
    '/superadmin/ops/servers/s1/docker',
    '/superadmin/ops/cli',
    '/superadmin/database',
    '/superadmin/assistente',
    '/superadmin/api-buscas/referencia',
  ])('páginas retiradas não existem mais: %s', async (path) => {
    const router = open(path);
    expect(await screen.findByText('Página não encontrada')).toBeTruthy();
    expect(where(router)).toBe(path);
  });
});
