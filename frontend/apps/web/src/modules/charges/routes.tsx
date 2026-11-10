import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const ChargesPage = lazy(() => import('./ChargesPage'));

// Cobranças (módulo próprio) — relativo a /app. O credenciamento do provedor continua nas contas do Financeiro.
export const routes: RouteObject[] = [{ path: 'charges', element: <ChargesPage /> }];
