import { lazy, Suspense } from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { Spinner } from '@orvya/ui';

const CrmPage = lazy(() => import('./KanbanPage'));
function LegacyCrmRedirect() {
  const { search, hash } = useLocation();
  return <Navigate to={`/app/crm${search}${hash}`} replace />;
}
export const routes: RouteObject[] = [
  {
    path: 'crm',
    element: (
      <Suspense fallback={<Spinner />}>
        <CrmPage />
      </Suspense>
    ),
  },
  { path: 'kanban', element: <LegacyCrmRedirect /> },
];
