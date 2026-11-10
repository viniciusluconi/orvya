import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const PublicationsPage = lazy(() => import('./PublicationsPage'));
const PublicationSettingsPage = lazy(() => import('./PublicationSettingsPage'));

export const routes: RouteObject[] = [
  { path: 'publications', element: <PublicationsPage /> },
  { path: 'publications/settings', element: <PublicationSettingsPage /> },
];
