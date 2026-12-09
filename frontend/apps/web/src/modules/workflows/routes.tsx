import { lazy, Suspense, type ReactNode } from 'react';
import type { RouteObject } from 'react-router-dom';
import { PageLoading } from '@orvya/ui';

const WorkflowsListPage = lazy(() => import('./WorkflowsListPage'));
const WorkflowEditorPage = lazy(() => import('./WorkflowEditorPage'));
const S = ({ children }: { children: ReactNode }) => (
  <Suspense fallback={<PageLoading />}>{children}</Suspense>
);

export const routes: RouteObject[] = [
  {
    path: 'workflows',
    element: (
      <S>
        <WorkflowsListPage />
      </S>
    ),
  },
  {
    path: 'workflows/new',
    element: (
      <S>
        <WorkflowEditorPage />
      </S>
    ),
  },
  {
    path: 'workflows/:id',
    element: (
      <S>
        <WorkflowEditorPage />
      </S>
    ),
  },
];
