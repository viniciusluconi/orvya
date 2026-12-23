import { Banner, EmptyState } from '@/components/States';
import type { SignatureConnection } from './types';

/** O escritório já usa a assinatura digital: a lista abre, mesmo com a conta parada. */
export const isActivated = (connection: SignatureConnection | undefined) =>
  !!connection && (connection.connected || !!connection.status);

/** Assinatura digital ainda não ativada, ou em preparação. A ativação é feita por um administrador, no computador. */
export function NotActivated({ connection }: { connection: SignatureConnection }) {
  if (connection.provision?.status === 'PENDING')
    return (
      <EmptyState
        illustration="integrations"
        title="Preparando as assinaturas eletrônicas"
        description="Estamos preparando a conta de assinaturas eletrônicas do escritório. Em instantes a área abre pronta para acompanhar os envelopes."
      />
    );
  return (
    <EmptyState
      illustration="integrations"
      title="Assinatura digital não ativada"
      description="Um administrador do escritório faz a ativação pelo computador, em Configurações."
    />
  );
}

/** Aviso da conta parada. Os envelopes continuam à vista; enviar, anular e baixar esperam a volta dela. */
export function AccountNotice({ connection }: { connection: SignatureConnection | undefined }) {
  const status = connection?.status;
  if (!status || status === 'ACTIVE') return null;
  return (
    <Banner tone="warning" title="Assinaturas pausadas">
      {status === 'ACCOUNT_INACTIVE'
        ? 'Envios e downloads estão pausados no momento. Fale com o administrador do escritório.'
        : 'Um administrador precisa refazer a conexão pelo computador. Os envelopes continuam aqui.'}
    </Banner>
  );
}

/** Endereço antigo ou aviso guardado, num escritório sem a função. */
export function SignaturesUnavailable() {
  return (
    <EmptyState
      illustration="lock"
      title="Assinatura digital não disponível"
      description="Esta função não está ativa no seu escritório."
    />
  );
}
