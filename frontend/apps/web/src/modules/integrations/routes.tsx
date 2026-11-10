import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const IntegrationsPage = lazy(() => import('./IntegrationsPage'));

export const routes: RouteObject[] = [
  { path: 'integrations', element: <IntegrationsPage /> },
];
