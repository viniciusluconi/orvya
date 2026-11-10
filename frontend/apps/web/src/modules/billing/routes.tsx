import { Navigate, useLocation, useParams, type RouteObject } from 'react-router-dom';

function LegacyBillingRedirect() {
  const { tab } = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={`/app/financial/honoraries${tab ? `/${tab}` : ''}${search}${hash}`} replace />;
}

// Endereços antigos de Contratos continuam abrindo a aba Honorários no Financeiro.
export const routes: RouteObject[] = [
  { path: 'billing', element: <LegacyBillingRedirect /> },
  { path: 'billing/:tab', element: <LegacyBillingRedirect /> },
];
