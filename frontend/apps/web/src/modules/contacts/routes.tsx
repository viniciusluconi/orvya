import { lazy } from 'react';
import { Navigate, useParams, type RouteObject } from 'react-router-dom';

const ContactsListPage = lazy(() => import('./ContactsListPage'));
const ContactFormPage = lazy(() => import('./ContactFormPage'));
const ContactDetailPage = lazy(() => import('./ContactDetailPage'));
const ContactMergePage = lazy(() => import('./ContactMergePage'));
const ContactDuplicatesPage = lazy(() => import('./ContactDuplicatesPage'));

function ToData() {
  const { id } = useParams();
  return <Navigate to={`/app/contacts/${id}/data`} replace />;
}

// Contatos (doc 01 §3.7) — relativo a /app.
export const routes: RouteObject[] = [
  { path: 'contacts', element: <ContactsListPage /> },
  { path: 'contacts/new', element: <ContactFormPage /> },
  { path: 'contacts/merge', element: <ContactMergePage /> },
  { path: 'contacts/duplicates', element: <ContactDuplicatesPage /> },
  { path: 'contacts/:id', element: <ToData /> },
  { path: 'contacts/:id/edit', element: <ContactFormPage key="edit" /> },
  { path: 'contacts/:id/:tab', element: <ContactDetailPage /> },
];
