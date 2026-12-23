import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const TrashPage = lazy(() => import('./TrashPage'));

// Lixeira de contatos, processos, atendimentos e documentos — relativo a /app.
export const routes: RouteObject[] = [{ path: 'trash', element: <TrashPage /> }];
