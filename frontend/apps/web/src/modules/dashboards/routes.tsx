import { lazy } from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';

const DashboardsPage = lazy(() => import('./DashboardsPage'));
const ActivitiesAnalysisPage = lazy(() => import('./ActivitiesAnalysisPage'));

export const routes: RouteObject[] = [
  { path: 'dashboards', element: <Navigate to="overview" replace /> },
  { path: 'dashboards/activities', element: <ActivitiesAnalysisPage /> },
  { path: 'dashboards/:tab', element: <DashboardsPage /> },
];
