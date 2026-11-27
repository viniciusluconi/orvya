import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const PublicationsPage = lazy(() => import('./PublicationsPage'));
const PublicationSettingsPage = lazy(() => import('./PublicationSettingsPage'));
const PublicationDetailPage = lazy(() => import('./PublicationDetailPage'));

export const routes: RouteObject[] = [
  { path: 'publications', element: <PublicationsPage /> },
  { path: 'publications/settings', element: <PublicationSettingsPage /> },
  { path: 'publications/:id', element: <PublicationDetailPage /> },
];
