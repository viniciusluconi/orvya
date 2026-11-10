import { lazy } from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';

const NewSearchPage = lazy(() => import('./NewSearchPage'));
const ResultsPage = lazy(() => import('./ResultsPage'));

export const routes: RouteObject[] = [
  { path: 'lawsuit-search', element: <Navigate to="results" replace /> },
  { path: 'lawsuit-search/new', element: <NewSearchPage /> },
  { path: 'lawsuit-search/results', element: <ResultsPage /> },
];
