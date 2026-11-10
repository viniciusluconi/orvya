import { lazy, Suspense, type ReactNode } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Navigate } from 'react-router-dom';
import { Skeleton } from '@orvya/ui';

// E13 — Infraestrutura (VPS), Docker Manager e Alertas (doc 06 §B.8 e §C.7). Caminhos relativos a /superadmin.
const ServerPage = lazy(() => import('./ServerPage'));
const DockerPage = lazy(() => import('./DockerPage'));
const AlertsPage = lazy(() => import('./AlertsPage'));
const CliPage = lazy(() => import('./CliPage'));

const wrap = (el: ReactNode) => <Suspense fallback={<Skeleton height={24} count={6} />}>{el}</Suspense>;

export const routes: RouteObject[] = [
  { path: 'ops', element: <Navigate to="/superadmin/ops/servers" replace /> },
  { path: 'ops/servers', element: wrap(<ServerPage />) },
  { path: 'ops/servers/:id', element: wrap(<ServerPage />) },
  { path: 'ops/docker', element: wrap(<DockerPage />) },
  { path: 'ops/alerts', element: wrap(<AlertsPage />) },
  { path: 'ops/cli', element: wrap(<CliPage />) },
];
