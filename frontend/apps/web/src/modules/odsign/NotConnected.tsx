import { EmptyState, PageHeader } from '@orvya/ui';
import { siteUrl } from '@/lib/siteLinks';
import { OdsignConnectCta } from './ConnectButton';
import { useOdsignConnect } from './useOdsignConnect';

/**
 * Assinaturas eletrônicas sem conta conectada (lista, Configurar envelope e Configurações): o administrador conecta
 * com o botão Conectar com ODSign (ou cria a conta no ODSign pela mesma janela); os demais sabem a quem pedir.
 */
export function NotConnected({ canManage, available = true }: { canManage: boolean; available?: boolean }) {
  const connect = useOdsignConnect();
  return (
    <>
      <PageHeader title="Assinaturas eletrônicas" />
      <EmptyState
        illustration="integrations"
        title="Conecte a conta ODSign do escritório"
        description={
          canManage
            ? 'Envie documentos para assinatura pelo Orvya, acompanhe cada destinatário e guarde o documento assinado no contato e no processo.'
            : 'Peça a um administrador do escritório para conectar a conta ODSign.'
        }
        action={
          canManage ? (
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
