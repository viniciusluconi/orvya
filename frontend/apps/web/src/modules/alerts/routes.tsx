import { lazy, Suspense } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Spinner } from '@orvya/ui';

const AlertsPage = lazy(() => import('./AlertsPage'));

export const routes: RouteObject[] = [{ path: 'alerts', element: <Suspense fallback={<Spinner />}><AlertsPage /></Suspense> }];
