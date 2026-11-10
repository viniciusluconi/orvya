import { lazy } from 'react';
import { Navigate } from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';

// Rotas do painel Super Admin (relativas a /superadmin). As rotas ops/* são de outro módulo e montadas antes destas.
const P = {
  Dashboard: lazy(() => import('./pages/DashboardPage')),
  Tenants: lazy(() => import('./pages/TenantsPage')),
  TenantNew: lazy(() => import('./pages/TenantNewPage')),
  TenantDetail: lazy(() => import('./pages/TenantDetailPage')),
  Users: lazy(() => import('./pages/UsersPage')),
  UserDetail: lazy(() => import('./pages/UserDetailPage')),
  Admins: lazy(() => import('./pages/AdminsPage')),
  Plans: lazy(() => import('./pages/PlansPage')),
  Coupons: lazy(() => import('./pages/CouponsPage')),
  PlanForm: lazy(() => import('./pages/PlanFormPage')),
  Subscriptions: lazy(() => import('./pages/SubscriptionsPage')),
  Invoices: lazy(() => import('./pages/InvoicesPage')),
  InvoiceDetail: lazy(() => import('./pages/InvoiceDetailPage')),
  Dunning: lazy(() => import('./pages/DunningPage')),
  Reconciliation: lazy(() => import('./pages/ReconciliationPage')),
  Webhooks: lazy(() => import('./pages/WebhooksPage')),
  Metrics: lazy(() => import('./pages/MetricsPage')),
  Integrations: lazy(() => import('./pages/IntegrationsPage')),
  Settings: lazy(() => import('./pages/SettingsPage')),
  Notices: lazy(() => import('./pages/NoticesPage')),
  FeatureFlags: lazy(() => import('./pages/FeatureFlagsPage')),
  Limits: lazy(() => import('./pages/LimitsPage')),
  Audit: lazy(() => import('./pages/AuditPage')),
  System: lazy(() => import('./pages/SystemPage')),
  Database: lazy(() => import('./pages/DatabasePage')),
  Profile: lazy(() => import('./pages/ProfilePage')),
};
const SearchLayout = lazy(() => import('./searchApi/Layout'));
const SearchOverview = lazy(() => import('./searchApi/OverviewPage'));
const SearchCourt = lazy(() => import('./searchApi/CourtPage'));
const SearchSource = lazy(() => import('./searchApi/SourcePage'));
const SearchCaptcha = lazy(() => import('./searchApi/CaptchaPage'));
const SearchCredentials = lazy(() => import('./searchApi/CredentialsPage'));
const SearchCoverage = lazy(() => import('./searchApi/CoveragePage'));
const SearchReference = lazy(() => import('./searchApi/ReferencePage'));
const CalculationIndices = lazy(() => import('@/modules/calculations/IndicesPage'));
const NotFound = lazy(() => import('@/pages/NotFoundPage'));

export const routes: RouteObject[] = [
  { index: true, element: <P.Dashboard /> },
  { path: 'tenants', element: <P.Tenants /> },
  { path: 'tenants/new', element: <P.TenantNew /> },
  { path: 'tenants/:id/:tab?', element: <P.TenantDetail /> },
  { path: 'users', element: <P.Users /> },
  { path: 'users/:id', element: <P.UserDetail /> },
  { path: 'admins', element: <P.Admins /> },
  { path: 'plans', element: <P.Plans /> },
  { path: 'plans/new', element: <P.PlanForm /> },
  { path: 'plans/:id', element: <P.PlanForm /> },
  { path: 'coupons', element: <P.Coupons /> },
  { path: 'subscriptions', element: <P.Subscriptions /> },
  { path: 'invoices', element: <P.Invoices /> },
  { path: 'invoices/:id', element: <P.InvoiceDetail /> },
  { path: 'dunning', element: <P.Dunning /> },
  { path: 'billing/reconciliation', element: <P.Reconciliation /> },
  { path: 'billing/webhooks', element: <P.Webhooks /> },
  { path: 'billing/metrics', element: <P.Metrics /> },
  { path: 'integrations/assinatura-digital', element: <Navigate to="/superadmin/integrations?tab=signature" replace /> },
  { path: 'integrations/indices', element: <CalculationIndices /> },
  { path: 'api-buscas', element: <SearchLayout />, children: [
    { index: true, element: <SearchOverview /> },
    { path: 'tribunais', element: <SearchOverview /> },
    { path: 'tribunais/:slug', element: <SearchCourt /> },
    ...['jusbr', 'datajud', 'djen', 'lista-diaria'].map(path => ({ path, element: <SearchSource /> })),
    { path: '2captcha', element: <SearchCaptcha /> },
    { path: 'credenciais', element: <SearchCredentials /> },
    { path: 'cobertura', element: <SearchCoverage /> },
    { path: 'referencia', element: <SearchReference /> },
  ] },
  { path: 'integrations', element: <P.Integrations /> },
  { path: 'settings', element: <P.Settings /> },
  { path: 'notices', element: <P.Notices /> },
  { path: 'feature-flags', element: <P.FeatureFlags /> },
  { path: 'limits', element: <P.Limits /> },
  { path: 'audit', element: <P.Audit /> },
  { path: 'system', element: <P.System /> },
  { path: 'database', element: <P.Database /> },
  { path: 'profile', element: <P.Profile /> },
  { path: '*', element: <NotFound /> },
];
