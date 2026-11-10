import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const ConsultationsListPage = lazy(() => import('./ConsultationsListPage'));
const ConsultationDetailPage = lazy(() => import('./ConsultationDetailPage'));

// Atendimentos (doc 01 §3.14) — relativo a /app.
export const routes: RouteObject[] = [
  { path: 'consultations', element: <ConsultationsListPage /> },
  { path: 'consultations/:id', element: <ConsultationDetailPage /> },
];
