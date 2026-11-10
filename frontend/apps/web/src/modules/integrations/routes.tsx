import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const IntegrationsPage = lazy(() => import('./IntegrationsPage'));
const WhatsappPage = lazy(() => import('./WhatsappPage'));

export const routes: RouteObject[] = [
  { path: 'integrations', element: <IntegrationsPage /> },
  { path: 'integrations/whatsapp', element: <WhatsappPage /> },
];
