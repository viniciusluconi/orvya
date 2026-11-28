import { lazy } from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router-dom';

const AdminPage = lazy(() => import('./AdminPage'));
const AiCreditsCheckoutPage = lazy(() => import('@/modules/aiAnalysis/AiCreditsCheckoutPage'));

/** Endereços antigos (/app/admin/...), de favoritos e e-mails, levam ao mesmo lugar em Configurações. */
function LegacyAdminRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${pathname.replace(/^\/app\/admin/, '/app/config')}${search}${hash}`} replace />;
}

// Configurações do escritório (doc 01 §3.19) — relativo a /app.
export const routes: RouteObject[] = [
  { path: 'config', element: <Navigate to="/app/config/office" replace /> },
  // Compra de créditos de IA no formato do checkout do plano (desde 28/11/2026).
  { path: 'config/ai-credits/comprar', element: <AiCreditsCheckoutPage /> },
  { path: 'config/:tab', element: <AdminPage /> },
  { path: 'config/:tab/*', element: <AdminPage /> },
  { path: 'admin', element: <LegacyAdminRedirect /> },
  { path: 'admin/*', element: <LegacyAdminRedirect /> },
];
