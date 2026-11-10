import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const SearchPage = lazy(() => import('./SearchPage'));

// Busca global (doc 01 §1.2) — relativo a /app.
export const routes: RouteObject[] = [{ path: 'search', element: <SearchPage /> }];
