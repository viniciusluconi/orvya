import { lazy, Suspense, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, EmptyState, PageHeader, PageLoading } from '@orvya/ui';
import { AddActionButton } from '@/components/AddButton';
import { usePerms } from '@/lib/auth';
import { useAccounts } from '@/modules/financial/api';
import { chargeAccounts } from './api';
import { ErrorCard } from '@/components/ErrorCard';

const ChargesTab = lazy(() => import('./ChargesTab'));

/**
 * Cobranças: módulo próprio (fora do Financeiro) com as cobranças emitidas pelo provedor credenciado em cada conta
 * financeira (Asaas ou Efí) — situação, listagem, emissão e, na Efí, o painel de carnês e boletos.
 */
export default function ChargesPage() {
  const perms = usePerms();
  const navigate = useNavigate();
  const accounts = useAccounts(perms.can('financial.access'));
  const credentialed = chargeAccounts(accounts.data);
  const [creating, setCreating] = useState(false);
  if (!perms.can('financial.access'))
    return (
      <>
        <PageHeader title="Cobranças" />
        <EmptyState
          illustration="lock"
          title="Acesso restrito"
          description="Você não tem permissão para acessar as cobranças. Solicite ao administrador do escritório."
        />
      </>
    );
  return (
    <>
      <PageHeader title="Cobranças" />
      <Suspense fallback={<PageLoading />}>
        {accounts.isError ? (
          <ErrorCard
            title="Não foi possível consultar as contas de cobrança."
            error={accounts.error}
            onRetry={() => accounts.refetch()}
          />
        ) : accounts.isLoading ? (
          <PageLoading />
        ) : credentialed.length ? (
          <ChargesTab
            accounts={credentialed}
            creating={creating}
            onCreatingChange={setCreating}
            action={
              <AddActionButton
                text="Adicionar cobrança"
                disabled={perms.readOnly || accounts.isFetching}
                onClick={() => setCreating(true)}
              />
            }
          />
        ) : (
          <EmptyState
            illustration="charges"
            title="Credencie uma conta para emitir cobranças"
            description="Conecte uma conta financeira ao Asaas ou à Efí Bank."
            action={
              <Button
                disabled={perms.readOnly}
                onClick={() => navigate('/app/financial/settings?section=accounts')}
              >
                Credenciar conta
              </Button>
            }
          />
        )}
      </Suspense>
    </>
  );
}
