import { lazy, Suspense } from 'react';
import type { RouteObject } from 'react-router-dom';
import { PageLoading } from '@orvya/ui';

const AlertsPage = lazy(() => import('./AlertsPage'));

export const routes: RouteObject[] = [
  {
    path: 'alerts',
    element: (
      <Suspense fallback={<PageLoading />}>
        <AlertsPage />
      </Suspense>
    ),
  },
];
