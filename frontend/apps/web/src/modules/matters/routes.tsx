import { lazy } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';

const MattersListPage = lazy(() => import('./MattersListPage'));
const MatterFormPage = lazy(() => import('./MatterFormPage'));
const MatterDetailPage = lazy(() => import('./MatterDetailPage'));
const MattersHistoryPage = lazy(() => import('./MattersHistoryPage'));
const MatterValuesPage = lazy(() => import('./MatterValuesPage'));

function MatterEditRedirect() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const next = new URLSearchParams(search);
  next.set('edit', '1');
  return <Navigate to={`/app/matters/${id}?${next}`} replace />;
}

// Processos (doc 01 §3.8/§3.9) — relativo a /app.
export const routes: RouteObject[] = [
  { path: 'matters', element: <MattersListPage /> },
  { path: 'matters/new', element: <MatterFormPage key="new" /> },
  { path: 'matters/history', element: <MattersHistoryPage /> },
  { path: 'matters/:id/edit', element: <MatterEditRedirect /> },
  { path: 'matters/:id/values', element: <MatterValuesPage /> },
  { path: 'matters/:id', element: <MatterDetailPage /> },
];
