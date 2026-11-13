import { lazy } from 'react';

const IndicesPage = lazy(() => import('@/modules/calculations/IndicesPage'));

/** Índices dos cálculos (Banco Central, IBGE, IPEA e B3) no contexto das integrações: sincronização e situação de cada série. */
export default function IndicesIntegrationPage() {
  return <IndicesPage />;
}
