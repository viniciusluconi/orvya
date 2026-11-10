import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const SupportPage = lazy(() => import('./SupportPage'));

// Suporte (doc 01 §3.22) — relativo a /app.
export const routes: RouteObject[] = [{ path: 'support', element: <SupportPage /> }];
