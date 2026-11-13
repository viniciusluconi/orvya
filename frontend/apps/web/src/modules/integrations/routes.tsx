import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const IntegrationsPage = lazy(() => import('./IntegrationsPage'));

// `integrations/:item` abre direto as configurações da integração escolhida no menu secundário.
export const routes: RouteObject[] = [
  { path: 'integrations', element: <IntegrationsPage /> },
  { path: 'integrations/:item', element: <IntegrationsPage /> },
];
