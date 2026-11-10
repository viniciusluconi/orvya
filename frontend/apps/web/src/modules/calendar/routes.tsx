import { lazy, Suspense } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Spinner } from '@orvya/ui';

const CalendarPage = lazy(() => import('./CalendarPage'));

export const routes: RouteObject[] = [
  { path: 'calendar', element: <Suspense fallback={<Spinner />}><CalendarPage /></Suspense> },
];
