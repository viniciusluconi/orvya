import { lazy, type ReactNode } from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';
import { useOdsignEnabled } from './api';

const NotFoundPage = lazy(() => import('@/pages/NotFoundPage'));
const EnvelopesPage = lazy(() => import('./EnvelopesPage'));
const EnvelopeComposePage = lazy(() => import('./EnvelopeComposePage'));
const EnvelopeDetailPage = lazy(() => import('./EnvelopeDetailPage'));
const OdsignSettingsPage = lazy(() => import('./OdsignSettingsPage'));
const OdsignConnectReturnPage = lazy(() => import('./OdsignConnectReturnPage'));

/** Acesso às assinaturas conforme o plano do escritório. */
function Enabled({ children }: { children: ReactNode }) {
  return useOdsignEnabled() ? children : <NotFoundPage />;
}

// ODSign (assinatura eletrônica) — relativo a /app.
export const routes: RouteObject[] = [
  {
    path: 'odsign',
    element: (
      <Enabled>
        <EnvelopesPage />
      </Enabled>
    ),
  },
  { path: 'odsign/envelopes', element: <Navigate to="/app/odsign" replace /> },
  {
    path: 'odsign/new',
    element: (
      <Enabled>
        <EnvelopeComposePage />
      </Enabled>
    ),
  },
  {
    path: 'odsign/envelopes/:id',
    element: (
      <Enabled>
        <EnvelopeDetailPage />
      </Enabled>
    ),
  },
  {
    path: 'odsign/settings',
    element: (
      <Enabled>
        <OdsignSettingsPage />
      </Enabled>
    ),
  },
];

/**
 * Volta da janela do "Conectar com ODSign": com sessão, mas fora do menu do app (a janela é pequena e fecha sozinha).
 * Entra no roteador ao lado de /app (app/router.tsx).
 */
export const returnRoute: RouteObject = { path: '/app/odsign/conexao', element: <OdsignConnectReturnPage /> };
