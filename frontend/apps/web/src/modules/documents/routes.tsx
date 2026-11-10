import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const DocumentRoute = lazy(() => import('./DocumentRoute'));
const DocumentsPage = lazy(() => import('./DocumentsPage'));
const TemplatesPage = lazy(() => import('./TemplatesPage'));

// Documentos e modelos (doc 01 §3.15) — relativo a /app.
export const routes: RouteObject[] = [
  { path: 'documents', element: <DocumentsPage /> },
  { path: 'documents/new', element: <DocumentRoute kind="DOCUMENT_FILE" /> },
  { path: 'documents/generate', element: <DocumentRoute kind="DOCUMENT_STANDARD" /> },
  { path: 'documents/:id/edit', element: <DocumentRoute kind="DOCUMENT_FILE" /> },
  { path: 'documents/templates', element: <TemplatesPage /> },
];
