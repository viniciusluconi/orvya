import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
const List = lazy(() => import('./SignaturesPage'));
const Form = lazy(() => import('./EnvelopeForm'));
const Detail = lazy(() => import('./EnvelopePage'));
const Sent = lazy(() => import('./EnvelopeSentPage'));
export const routes: RouteObject[] = [
  { path: 'assinaturas', element: <List /> },
  { path: 'assinaturas/nova', element: <Form /> },
  { path: 'assinaturas/:id', element: <Detail /> },
  { path: 'assinaturas/:id/editar', element: <Form /> },
  { path: 'assinaturas/:id/enviado', element: <Sent /> },
];
