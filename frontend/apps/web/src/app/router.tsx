import { NavigationCoordinator } from './NavigationCoordinator';
import { RecoveryBoundary } from '@/components/RecoveryBoundary';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation, type RouteObject } from 'react-router-dom';
import { Banner, Button, EmptyState, ErrorState, PageLoading, useToast } from '@orvya/ui';
import { errorMessage } from '@/lib/api';
import { hasPlatformArea, platformAreasAnyForPage, platformAreasForPage, platformHome } from '@orvya/shared';
import { AuthProvider, sessionExpired, useMe, useSignOut } from '@/lib/auth';
import { PublicLayout } from '@/layouts/PublicLayout';
import { AppShell } from '@/layouts/AppShell';
import { SuperAdminShell } from '@/layouts/SuperAdminShell';
import { PortalShell } from '@/layouts/PortalShell';
import { siteOnThisHost, siteUrl } from '@/lib/siteLinks';
import { QuickAddProvider } from './quickAdd';
import { routes as workspace } from '@/modules/workspace/routes';
import { routes as calendar } from '@/modules/calendar/routes';
import { routes as workflows } from '@/modules/workflows/routes';
import { routes as contacts } from '@/modules/contacts/routes';
import { routes as consultations } from '@/modules/consultations/routes';
import { routes as matters } from '@/modules/matters/routes';
import { routes as lawsuitSearch } from '@/modules/lawsuitSearch/routes';
import { routes as publications } from '@/modules/publications/routes';
import { routes as financial } from '@/modules/financial/routes';
import { routes as charges } from '@/modules/charges/routes';
import { routes as billing } from '@/modules/billing/routes';
import { routes as documents } from '@/modules/documents/routes';
import { routes as dashboards } from '@/modules/dashboards/routes';
import { routes as alerts } from '@/modules/alerts/routes';
import { routes as support } from '@/modules/support/routes';
import { routes as admin } from '@/modules/admin/routes';
import { routes as profile } from '@/modules/profile/routes';
import { routes as plan } from '@/modules/plan/routes';
import { routes as search } from '@/modules/search/routes';
import { routes as integrations } from '@/modules/integrations/routes';
import { returnRoute as odsignReturn, routes as odsign } from '@/modules/odsign/routes';
import { routes as superadmin } from '@/modules/superadmin/routes';
import { routes as portal } from '@/modules/portal/routes';

import { routes as calculations } from '@/modules/calculations/routes';
import { routes as reports } from '@/modules/reports/routes';

const DeletionInfo = lazy(() => import('@/pages/public/AccountDeletion').then(m => ({ default: m.DeletionInfo })));
const DeleteAccount = lazy(() => import('@/pages/public/AccountDeletion').then(m => ({ default: m.DeleteAccount })));
const LoginPage = lazy(() => import('@/pages/public/LoginPage'));
const SignOutPage = lazy(() => import('@/pages/SignOutPage'));
const InstallPage = lazy(() => import('@/pages/public/InstallPage'));
const NotFoundPage = lazy(() => import('@/pages/NotFoundPage'));
const StyleguidePage = lazy(() => import('@/pages/StyleguidePage'));
const Pw = {
  Forgot: lazy(() => import('@/pages/public/PasswordPages').then((m) => ({ default: m.ForgotPasswordPage }))),
  Reset: lazy(() => import('@/pages/public/PasswordPages').then((m) => ({ default: m.ResetPasswordPage }))),
  Invite: lazy(() => import('@/pages/public/PasswordPages').then((m) => ({ default: m.AcceptInvitePage }))),
  Signup: lazy(() => import('@/pages/public/SignupPage').then((m) => ({ default: m.SignupPage }))),
};

const S = ({ children }: { children: ReactNode }) => <Suspense fallback={<PageLoading />}>{children}</Suspense>;

function RouteError() {
  return <ErrorState title="Não foi possível abrir esta página." description="Recarregue para tentar novamente; o endereço será mantido." actions={<Button size="sm" onClick={() => window.location.reload()}>Recarregar aplicativo</Button>} />;
}

/**
 * Endereço fora das áreas do app: o site e a central de ajuda ficam fora do app, então um link antigo (como
 * `app.orvya.net/termos`) segue para o mesmo caminho no site. Se o site estiver no próprio host (desenvolvimento),
 * mostra a página não encontrada, sem laço.
 */
function OutsideApp() {
  const loc = useLocation();
  const [leave] = useState(() => !siteOnThisHost());
  const target = siteUrl(loc.pathname + loc.search + loc.hash);
  useEffect(() => { if (leave) window.location.replace(target); }, [leave, target]);
  return <PublicLayout>{leave ? <PageLoading /> : <Suspense fallback={<PageLoading />}><NotFoundPage /></Suspense>}</PublicLayout>;
}

function RedirectToLogin() {
  const loc = useLocation();
  const [expired] = useState(() => sessionExpired.read());
  return <Navigate to={`/login?${expired ? 'expired=1&' : ''}next=${encodeURIComponent(loc.pathname + loc.search + loc.hash)}`} replace />;
}

/** Área autenticada: exige sessão. */
function Authed() {
  return (
    <AuthProvider fallback={<RedirectToLogin />}>
      <SessionContent />
    </AuthProvider>
  );
}

function SessionContent() {
  const me = useMe();
  return <QuickAddProvider key={`${me.user.id}:${me.tenant?.id ?? me.sessionKind}`}><S><Outlet /></S></QuickAddProvider>;
}

function RequireTenant() {
  const me = useMe();
  if (me.sessionKind === 'PORTAL') return <Navigate to="/portal" replace />;
  if (!me.tenant) return <Navigate to={me.user.platformRole !== 'NONE' ? '/superadmin' : '/login'} replace />;
  // Escritório suspenso/cancelado (ou trial encerrado): somente administradores entram em modo leitura; os demais veem a tela de bloqueio (doc 05 §5.3).
  if (me.tenant.readOnly && !me.impersonation && !me.membership?.isAdmin) return <TenantBlocked />;
  return <AppShell />;
}

function TenantBlocked() {
  const signOut = useSignOut();
  const toast = useToast();
  return (
    <PublicLayout>
      <Banner tone="danger" title="Acesso bloqueado">
        O acesso a este escritório está temporariamente suspenso. Procure o administrador do escritório.
      </Banner>
      <Button
        block
        onClick={async () => {
          try {
            await signOut();
            window.location.href = '/login';
          } catch (error) { toast.error(errorMessage(error)); }
        }}
      >
        Sair
      </Button>
    </PublicLayout>
  );
}

function RequirePlatform() {
  const me = useMe();
  const loc = useLocation();
  if (me.user.platformRole === 'NONE' || me.impersonation) return <NotFoundPage />;
  const page = loc.pathname.replace(/\/$/, '') === '/superadmin/features' && new URLSearchParams(loc.search).get('tab') === 'reviews'
    ? '/superadmin/reviews'
    : loc.pathname;
  const anyOf = platformAreasAnyForPage(page);
  if (!platformAreasForPage(page).every((area) => hasPlatformArea(me.user, area)) || (anyOf && !anyOf.some((area) => hasPlatformArea(me.user, area)))) {
    if (loc.pathname.replace(/\/$/, '') === '/superadmin') return <Navigate to={platformHome(me.user)} replace />;
    return <NotFoundPage />;
  }
  return <SuperAdminShell />;
}

function PlanModule({ name }: { name: string }) {
  const me = useMe();
  return me.features[name] === false
    ? <EmptyState illustration="lock" title="Função fora do plano" description="Esta função não está incluída no plano do escritório." />
    : <Outlet />;
}

const appRoutes: RouteObject[] = [
  { index: true, element: <Navigate to="workspace" replace /> },
  { element: <PlanModule name="workflows" />, children: workflows },
  { element: <PlanModule name="publications" />, children: publications },
  { element: <PlanModule name="calculations" />, children: calculations },
  { element: <PlanModule name="reports" />, children: reports },
  { element: <PlanModule name="lawsuitSearch" />, children: lawsuitSearch },
  ...workspace, ...calendar, ...contacts, ...consultations, ...matters, ...financial, ...charges, ...billing, ...documents, ...dashboards, ...alerts, ...support, ...admin, ...profile, ...plan, ...search, ...integrations, ...odsign,
  { path: '*', element: <NotFoundPage /> },
];

export const router = createBrowserRouter([{ element: <NavigationCoordinator />, errorElement: <RecoveryBoundary><RouteError /></RecoveryBoundary>, children: [
  {
    element: <Suspense fallback={<PublicLayout><PageLoading /></PublicLayout>}><Outlet /></Suspense>,
    errorElement: <PublicLayout><RouteError /></PublicLayout>,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/excluir-conta', element: <DeletionInfo /> },
      { path: '/sair', element: <SignOutPage /> },
      { path: '/forgot-password', element: <Pw.Forgot /> },
      { path: '/reset-password/:token', element: <Pw.Reset /> },
      { path: '/invite/:token', element: <Pw.Invite /> },
      { path: '/signup', element: <Pw.Signup /> },
      { path: '/install', element: <InstallPage /> },
      { path: '*', element: <OutsideApp /> },
    ],
  },
  { path: '/dev/styleguide', element: <S>{import.meta.env.DEV ? <StyleguidePage /> : <PublicLayout><NotFoundPage /></PublicLayout>}</S> },
  { path: '/', element: <Navigate to="/app" replace /> },
  {
    element: <Authed />,
    children: [
      odsignReturn,
      { path: '/app/conta/exclusao', element: <DeleteAccount /> },
      { path: '/app', element: <RequireTenant />, children: appRoutes },
      { path: '/superadmin', element: <RequirePlatform />, children: superadmin },
      { path: '/portal', element: <PortalShell />, children: portal },
    ],
  },
]}]);
