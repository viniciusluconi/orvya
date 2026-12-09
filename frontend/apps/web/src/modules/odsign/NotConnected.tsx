import { EmptyState, PageHeader, Spinner } from '@orvya/ui';
import { siteUrl } from '@/lib/siteLinks';
import type { OdsignConnection } from './api';
import { OdsignConnectCta } from './ConnectButton';
import { useOdsignConnect } from './useOdsignConnect';

/**
 * Assinaturas eletrônicas sem conta conectada (lista, Configurar envelope e Configurações): o administrador conecta
 * com o botão Conectar com ODSign (ou cria a conta no ODSign pela mesma janela); os demais sabem a quem pedir.
 *
 * Escritório cadastrado a partir de 09/12/2026: a conta ODSign é criada junto com o cadastro e esta tela só aparece
 * enquanto ela está sendo preparada (`PENDING`, a tela espera e abre sozinha) ou quando o e-mail do cadastro já tinha
 * conta no ODSign (`EMAIL_TAKEN`): aí o vínculo é de um clique, pela janela de consentimento.
 */
export function NotConnected({
  canManage,
  available = true,
  provision,
}: {
  canManage: boolean;
  available?: boolean;
  provision?: OdsignConnection['provision'];
}) {
  const connect = useOdsignConnect();

  if (provision?.status === 'PENDING') {
    return (
      <>
        <PageHeader title="Assinaturas eletrônicas" />
        <EmptyState
          illustration="integrations"
          title="Preparando as assinaturas eletrônicas"
          description={
            provision.message ??
            'Estamos preparando a conta de assinaturas eletrônicas do escritório. Em instantes a área abre pronta para enviar envelopes.'
          }
          action={<Spinner compact label="Criando a conta no ODSign…" />}
        />
      </>
    );
  }

  const takenByEmail = provision?.status === 'EMAIL_TAKEN';
  const cannotConnect = takenByEmail && (provision?.reason === 'role' || provision?.reason === 'conta');
  return (
    <>
      <PageHeader title="Assinaturas eletrônicas" />
      <EmptyState
        illustration="integrations"
        title={takenByEmail ? 'Conecte sua conta ODSign' : 'Conecte a conta ODSign do escritório'}
        description={
          canManage
            ? (provision?.message ??
              'Envie documentos para assinatura pelo Orvya, acompanhe cada destinatário e guarde o documento assinado no contato e no processo.')
            : 'Peça a um administrador do escritório para conectar a conta ODSign.'
        }
        action={
          canManage && !cannotConnect ? (
            <OdsignConnectCta
              start={(mode) => void connect.start(mode)}
              busy={connect.busy}
              available={available}
            />
          ) : undefined
        }
        learnMore={
          <a
            href={siteUrl('/ajuda/assinatura-eletronica/conectar-o-odsign')}
            target="_blank"
            rel="noreferrer"
          >
            Como conectar o ODSign (central de ajuda)
          </a>
        }
      />
      {connect.dialogs}
    </>
  );
}
