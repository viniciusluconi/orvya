import { lazy, type ReactNode } from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';
import { useRgpsEnabled } from './rgps/api';

const Home = lazy(() => import('./CalculationsHome'));
const List = lazy(() => import('./CalculationsPage'));
const Saved = lazy(() => import('./SavedCalculationsPage'));
const Form = lazy(() => import('./CalculationPage'));
const Memory = lazy(() => import('./CalculationMemoryPage'));
const Benefits = lazy(() => import('./rgps/BenefitsPage'));
const Arrears = lazy(() => import('./rgps/ArrearsPage'));
const Utilities = lazy(() => import('./rgps/UtilitiesPage'));

/** Acesso aos cálculos previdenciários conforme o plano do escritório. */
function RgpsGate({ children }: { children: ReactNode }) {
  return useRgpsEnabled() ? <>{children}</> : <Navigate to="/app/calculos" replace />;
}

export const routes: RouteObject[] = [
  { path: 'calculos', element: <Home /> },
  { path: 'calculos/atualizacao', element: <List /> },
  { path: 'calculos/novo', element: <Form key="new" /> },
  {
    path: 'calculos/meus',
    element: (
      <RgpsGate>
        <Saved />
      </RgpsGate>
    ),
  },
  { path: 'calculos/rgps', element: <Navigate to="/app/calculos" replace /> },
  {
    path: 'calculos/rgps/beneficios',
    element: (
      <RgpsGate>
        <Benefits key="new" />
      </RgpsGate>
    ),
  },
  {
    path: 'calculos/rgps/beneficios/:id',
    element: (
      <RgpsGate>
        <Benefits />
      </RgpsGate>
    ),
  },
  {
    path: 'calculos/rgps/atrasados',
    element: (
      <RgpsGate>
        <Arrears key="new" />
      </RgpsGate>
    ),
  },
  {
    path: 'calculos/rgps/atrasados/:id',
    element: (
      <RgpsGate>
        <Arrears />
      </RgpsGate>
    ),
  },
  {
    path: 'calculos/rgps/utilidades',
    element: (
      <RgpsGate>
        <Utilities />
      </RgpsGate>
    ),
  },
  { path: 'calculos/:id', element: <Form /> },
  { path: 'calculos/:id/memoria', element: <Memory /> },
];
