import { lazy } from 'react';
import { BackLink } from '../../kit';
import { integrationPath } from '../../paths';

const IndicesPage = lazy(() => import('@/modules/calculations/IndicesPage'));

/** Índices dos cálculos (Banco Central, IBGE, IPEA e B3) no contexto das integrações: sincronização e situação de cada série. */
export default function IndicesIntegrationPage() {
  return (
    <>
      <BackLink to={integrationPath()} label="Integrações" />
      <IndicesPage />
    </>
  );
}
