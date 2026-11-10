import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const PlanPage = lazy(() => import('./PlanPage'));
const CheckoutPage = lazy(() => import('./CheckoutPage'));

// Plano de uso (doc 01 §3.21) — relativo a /app.
export const routes: RouteObject[] = [
  { path: 'plan', element: <PlanPage /> },
  { path: 'plan/checkout', element: <CheckoutPage /> },
];
