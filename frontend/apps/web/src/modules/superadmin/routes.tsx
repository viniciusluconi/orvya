import { lazy } from 'react';
import { Navigate, useLocation, useParams, type RouteObject } from 'react-router-dom';
import { accountsPath, billingPath, conversionsPath, integrationPath, invoicePath, officePath, plansPath, reviewsPath, settingsPath, type OfficeTab, type UserTab, userPath, whatsappPath } from './paths';

// Rotas do painel Super Admin, relativas a /superadmin.
const P = {
  Dashboard: lazy(() => import('./pages/DashboardPage')),
  Accounts: lazy(() => import('./pages/accounts/AccountsPage')),
  Acquisition: lazy(() => import('./pages/acquisition/AcquisitionPage')),
  OfficeDetail: lazy(() => import('./pages/accounts/OfficeDetailPage')),
  UserDetail: lazy(() => import('./pages/UserDetailPage')),
  Support: lazy(() => import('./pages/support/SupportPage')),
  Plans: lazy(() => import('./pages/plans/PlansPage')),
  Billing: lazy(() => import('./pages/billing/BillingPage')),
  InvoiceDetail: lazy(() => import('./pages/InvoiceDetailPage')),
  Reviews: lazy(() => import('./pages/reviews/ReviewsPage')),
  Integrations: lazy(() => import('./pages/integrations/IntegrationsOverviewPage')),
  IntegrationDetail: lazy(() => import('./pages/integrations/IntegrationDetailPage')),
  Team: lazy(() => import('./pages/team/TeamPage')),
  Activity: lazy(() => import('./pages/activity/ActivityPage')),
  Settings: lazy(() => import('./pages/settings/SettingsPage')),
  Profile: lazy(() => import('./pages/ProfilePage')),
};
const NotFound = lazy(() => import('@/pages/NotFoundPage'));
const Search = {
  Layout: lazy(() => import('./searchApi/Layout')),
  Overview: lazy(() => import('./searchApi/OverviewPage')),
  Court: lazy(() => import('./searchApi/CourtPage')),
  Source: lazy(() => import('./searchApi/SourcePage')),
  Captcha: lazy(() => import('./searchApi/CaptchaPage')),
  Credentials: lazy(() => import('./searchApi/CredentialsPage')),
  Coverage: lazy(() => import('./searchApi/CoveragePage')),
};
const Indices = lazy(() => import('./pages/integrations/IndicesIntegrationPage'));

/** Mantém a busca e os filtros da URL antiga ao redirecionar (ex.: `/superadmin/tenants?status=TRIAL`). */
function Redirect({ to }: { to: string | ((params: Record<string, string | undefined>, search: URLSearchParams) => string) }) {
  const params = useParams();
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const target = typeof to === 'function' ? to(params, search) : to;
  const [path, query = ''] = target.split('?');
  const merged = new URLSearchParams(query);
  search.forEach((value, key) => { if (!merged.has(key)) merged.set(key, value); });
  const text = merged.toString();
  return <Navigate to={`${path}${text ? `?${text}` : ''}${location.hash}`} replace />;
}

/** As revisões por IA saíram de Funcionalidades (`?tab=reviews`) para uma área própria do menu. */
function FeaturesOrReviews() {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  if (params.get('tab') !== 'reviews') return <Redirect to={plansPath('functions')} />;
  params.delete('tab');
  // Os filtros da antiga aba eram os do histórico (busca, situação, alvo e página).
  const history = ['q', 'status', 'target', 'page'].some((key) => params.has(key));
  const target = new URL(reviewsPath(history ? 'history' : undefined), 'http://x');
  params.forEach((value, key) => target.searchParams.set(key, value));
  return <Navigate to={`${target.pathname}${target.search}${hash}`} replace />;
}

const OFFICE_TABS: Record<string, OfficeTab> = { overview: 'overview', users: 'members', billing: 'billing', limits: 'plan', integrations: 'integrations', audit: 'activity', exports: 'exports' };
const USER_TABS: Record<string, UserTab> = { tenants: 'tenants', sessions: 'sessions', audit: 'audit' };
const SEARCH_SOURCES = new Set(['jusbr', 'datajud', 'djen', 'lista-diaria', '2captcha', 'credenciais', 'cobertura', 'tribunais']);

export const routes: RouteObject[] = [
  { index: true, element: <P.Dashboard /> },
  { path: 'accounts', element: <P.Accounts /> },
  { path: 'accounts/offices/:id', element: <P.OfficeDetail /> },
  { path: 'accounts/users/:id', element: <P.UserDetail /> },
  { path: 'acquisition', element: <P.Acquisition /> },
  { path: 'support', element: <P.Support /> },
  { path: 'support/whatsapp', element: <P.IntegrationDetail section="whatsapp" /> },
  { path: 'acquisition/conversions', element: <P.IntegrationDetail section="ads-conversions" /> },
  { path: 'plans', element: <P.Plans /> },
  { path: 'billing', element: <P.Billing /> },
  { path: 'billing/invoices/:id', element: <P.InvoiceDetail /> },
  { path: 'features', element: <FeaturesOrReviews /> },
  { path: 'reviews', element: <P.Reviews /> },
  { path: 'integrations', element: <P.Integrations /> },
  { path: 'integrations/courts', element: <Search.Layout />, children: [
    { index: true, element: <Search.Overview /> },
    { path: 'tribunais', element: <Search.Overview /> },
    { path: 'tribunais/:slug', element: <Search.Court /> },
    ...['jusbr', 'datajud', 'djen', 'lista-diaria'].map((path) => ({ path, element: <Search.Source /> })),
    { path: '2captcha', element: <Search.Captcha /> },
    { path: 'credenciais', element: <Search.Credentials /> },
    { path: 'cobertura', element: <Search.Coverage /> },
  ] },
  { path: 'integrations/indices', element: <Indices /> },
  { path: 'integrations/whatsapp', element: <Redirect to={whatsappPath()} /> },
  { path: 'integrations/ads-conversions', element: <Redirect to={conversionsPath} /> },
  { path: 'integrations/github', element: <Redirect to={reviewsPath('repository')} /> },
  { path: 'integrations/:key', element: <P.IntegrationDetail /> },
  { path: 'team', element: <P.Team /> },
  { path: 'activity', element: <P.Activity /> },
  { path: 'settings', element: <P.Settings /> },
  { path: 'profile', element: <P.Profile /> },

  // Endereços anteriores → destino consolidado.
  { path: 'tenants', element: <Redirect to={accountsPath('offices')} /> },
  { path: 'tenants/new', element: <Redirect to={accountsPath('offices', { new: 'office' })} /> },
  { path: 'tenants/:id/:tab?', element: <Redirect to={(p) => officePath(p.id ?? '', OFFICE_TABS[p.tab ?? 'overview'] ?? 'overview')} /> },
  { path: 'users', element: <Redirect to={accountsPath('users')} /> },
  { path: 'users/:id', element: <Redirect to={(p, search) => userPath(p.id ?? '', USER_TABS[search.get('tab') ?? 'tenants'])} /> },
  { path: 'limits', element: <Redirect to={accountsPath('offices')} /> },
  { path: 'admins', element: <Redirect to="/superadmin/team" /> },
  { path: 'coupons', element: <Redirect to={plansPath('coupons')} /> },
  { path: 'plans/new', element: <Redirect to={plansPath('plans', { edit: 'new' })} /> },
  { path: 'plans/:id', element: <Redirect to={(p) => plansPath('plans', { edit: p.id })} /> },
  { path: 'subscriptions', element: <Redirect to={billingPath('subscriptions')} /> },
  { path: 'invoices', element: <Redirect to={billingPath('invoices')} /> },
  { path: 'invoices/:id', element: <Redirect to={(p) => invoicePath(p.id ?? '')} /> },
  { path: 'dunning', element: <Redirect to={billingPath('dunning')} /> },
  { path: 'billing/reconciliation', element: <Redirect to={billingPath('reconciliation')} /> },
  { path: 'billing/webhooks', element: <Redirect to={billingPath('reconciliation', { section: 'webhooks' })} /> },
  { path: 'billing/metrics', element: <Redirect to={billingPath('results')} /> },
  { path: 'feature-flags', element: <Redirect to={plansPath('functions')} /> },
  { path: 'notices', element: <Redirect to={settingsPath('communication')} /> },
  { path: 'audit', element: <Redirect to="/superadmin/activity" /> },
  { path: 'api-buscas', element: <Redirect to={integrationPath('courts')} /> },
  { path: 'api-buscas/referencia', element: <NotFound /> },
  { path: 'api-buscas/tribunais/:slug', element: <Redirect to={(p) => `${integrationPath('courts')}/tribunais/${p.slug ?? ''}`} /> },
  { path: 'api-buscas/:source', element: <Redirect to={(p) => `${integrationPath('courts')}${SEARCH_SOURCES.has(p.source ?? '') ? `/${p.source}` : ''}`} /> },
  { path: 'system', element: <Redirect to="/superadmin" /> },
  { path: '*', element: <NotFound /> },
];
