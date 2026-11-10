import { lazy } from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';

const MattersPage = lazy(() => import('./PortalMattersPage'));
const MatterPage = lazy(() => import('./PortalMatterPage'));
const PaymentsPage = lazy(() => import('./PortalPaymentsPage'));
const NewsPage = lazy(() => import('./PortalNewsPage'));
const ProfilePage = lazy(() => import('./PortalProfilePage'));

export const routes: RouteObject[] = [
  { index: true, element: <MattersPage /> },
  { path: 'matters', element: <Navigate to="/portal" replace /> },
  { path: 'matters/:id', element: <MatterPage /> },
  { path: 'payments', element: <PaymentsPage /> },
  { path: 'news', element: <NewsPage /> },
  { path: 'profile', element: <ProfilePage /> },
  { path: '*', element: <Navigate to="/portal" replace /> },
];
