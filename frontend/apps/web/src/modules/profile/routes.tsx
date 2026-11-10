import { lazy } from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';

const ProfilePage = lazy(() => import('./ProfilePage'));

// Meu perfil (doc 01 §3.20) — relativo a /app.
export const routes: RouteObject[] = [
  { path: 'profile', element: <Navigate to="/app/profile/identification" replace /> },
  { path: 'profile/:tab', element: <ProfilePage /> },
];
