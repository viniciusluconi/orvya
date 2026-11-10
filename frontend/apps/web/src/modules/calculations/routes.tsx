import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
const List = lazy(() => import('./CalculationsPage'));
const Form = lazy(() => import('./CalculationPage'));
const Memory = lazy(() => import('./CalculationMemoryPage'));
export const routes: RouteObject[] = [
  { path: 'calculos', element: <List /> },
  { path: 'calculos/novo', element: <Form key="new" /> },
  { path: 'calculos/:id', element: <Form /> },
  { path: 'calculos/:id/memoria', element: <Memory /> },
];
