import { NavigationCoordinator } from './NavigationCoordinator';
import { RecoveryBoundary } from '@/components/RecoveryBoundary';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation, type RouteObject } from 'react-router-dom';
import { Banner, Button, ErrorState, Spinner, useToast } from '@orvya/ui';
import { errorMessage } from '@/lib/api';
import { hasPlatformArea, platformAreasAnyForPage, platformAreasForPage, platformHome } from '@orvya/shared';
import { AuthProvider, sessionExpired, useMe, useSignOut } from '@/lib/auth';
import { PublicLayout } from '@/layouts/PublicLayout';
import { AppShell } from '@/layouts/AppShell';
import { SuperAdminShell } from '@/layouts/SuperAdminShell';
import { PortalShell } from '@/layouts/PortalShell';
import { isSitePath } from '@/site/paths';
import { siteHref } from '@/site/origins';
import { QuickAddProvider } from './quickAdd';
import { routes as workspace } from '@/modules/workspace/routes';
import { routes as kanban } from '@/modules/kanban/routes';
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

const LoginPage = lazy(() => import('@/pages/public/LoginPage'));
const SignOutPage = lazy(() => import('@/pages/SignOutPage'));
const InstallPage = lazy(() => import('@/pages/public/InstallPage'));
const NotFoundPage = lazy(() => import('@/pages/NotFoundPage'));
const StyleguidePage = lazy(() => import('@/pages/StyleguidePage'));
const PhoneVerificationGate = lazy(() => import('@/pages/public/PhoneVerificationPage'));
const Pw = {
  Forgot: lazy(() => import('@/pages/public/PasswordPages').then((m) => ({ default: m.ForgotPasswordPage }))),
  Reset: lazy(() => import('@/pages/public/PasswordPages').then((m) => ({ default: m.ResetPasswordPage }))),
  Invite: lazy(() => import('@/pages/public/PasswordPages').then((m) => ({ default: m.AcceptInvitePage }))),
  Signup: lazy(() => import('@/pages/public/SignupPage').then((m) => ({ default: m.SignupPage }))),
};

const S = ({ children }: { children: ReactNode }) => <Suspense fallback={<Spinner className="min-h-svh" />}>{children}</Suspense>;

function RouteError() {
  return <ErrorState title="Não foi possível abrir esta página." description="Recarregue para tentar novamente; o endereço será mantido." actions={<Button size="sm" onClick={() => window.location.reload()}>Recarregar aplicativo</Button>} />;
}

/**
 * Página do site (início, planos, recursos, central de ajuda, termos…) aberta de dentro do app: o site é HTML gerado no
 * build, fora da SPA, então a navegação sai do app (no host do app, para o domínio do site). Se o servidor devolveu a
 * SPA para o mesmo endereço logo antes (sem o HTML do site), mostra a página não encontrada em vez de recarregar em laço.
 */
function SiteRedirect() {
  const loc = useLocation();
  const target = siteHref(loc.pathname + loc.search + loc.hash);
  const [looping] = useState(() => {
    try {
      const last = (sessionStorage.getItem('orvya.siteRedirect') ?? '').split('|');
      sessionStorage.setItem('orvya.siteRedirect', `${target}|${Date.now()}`);
      return last[0] === target && Date.now() - Number(last[1]) < 10_000;
    } catch {
      return false;
    }
  });
  useEffect(() => { if (!looping) window.location.replace(target); }, [looping, target]);
  return looping ? <S><NotFoundPage /></S> : <Spinner className="min-h-svh" />;
}

/** Endereço fora das áreas do app: página do site (sai da SPA) ou não encontrada. */
function OutsideApp() {
  const loc = useLocation();
  return isSitePath(loc.pathname) ? <SiteRedirect /> : <S><NotFoundPage /></S>;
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
  // SMS+ ligado e celular não confirmado: nenhuma tela abre antes da confirmação (a API responde PHONE_VERIFICATION_REQUIRED).
  if (me.phoneVerificationRequired) return <S><PhoneVerificationGate /></S>;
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
  const anyOf = platformAreasAnyForPage(loc.pathname);
  if (!platformAreasForPage(loc.pathname).every((area) => hasPlatformArea(me.user, area)) || (anyOf && !anyOf.some((area) => hasPlatformArea(me.user, area)))) {
    if (loc.pathname.replace(/\/$/, '') === '/superadmin') return <Navigate to={platformHome(me.user)} replace />;
    return <NotFoundPage />;
  }
  return <SuperAdminShell />;
}

const appRoutes: RouteObject[] = [
  { index: true, element: <Navigate to="workspace" replace /> },
  ...workspace, ...kanban, ...calendar, ...workflows, ...contacts, ...consultations, ...matters, ...lawsuitSearch, ...publications,
  ...calculations, ...reports, ...financial, ...charges, ...billing, ...documents, ...dashboards, ...alerts, ...support, ...admin, ...profile, ...plan, ...search, ...integrations, ...odsign,
  { path: '*', element: <NotFoundPage /> },
];

export const router = createBrowserRouter([{ element: <NavigationCoordinator />, errorElement: <RecoveryBoundary><RouteError /></RecoveryBoundary>, children: [
  { path: '/login', element: <S><LoginPage /></S> },
  // "Sair" do site: encerra a sessão no host do app e volta para a página do site (`?volta=`).
  { path: '/sair', element: <S><SignOutPage /></S> },
  { path: '/forgot-password', element: <S><Pw.Forgot /></S> },
  { path: '/reset-password/:token', element: <S><Pw.Reset /></S> },
  { path: '/invite/:token', element: <S><Pw.Invite /></S> },
  { path: '/signup', element: <S><Pw.Signup /></S> },
  { path: '/install', element: <S><InstallPage /></S> },
  { path: '/dev/styleguide', element: <S>{import.meta.env.DEV ? <StyleguidePage /> : <NotFoundPage />}</S> },
  // O site público e a central de ajuda (raiz, /planos, /recursos, /ajuda, /termos…) são páginas geradas no build
  // (`src/site`, servidas pelo nginx): uma navegação do app para elas sai da SPA.
  { path: '/', element: <SiteRedirect /> },
  {
    element: <Authed />,
    children: [
      odsignReturn,
      { path: '/app', element: <RequireTenant />, children: appRoutes },
      { path: '/superadmin', element: <RequirePlatform />, children: superadmin },
      { path: '/portal', element: <PortalShell />, children: portal },
    ],
  },
  { path: '*', element: <OutsideApp /> },
]}]);
