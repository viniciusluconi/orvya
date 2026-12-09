import { Banner } from '@orvya/ui';
import type { OdsignConnection } from './api';
import { OdsignConnectButton } from './ConnectButton';
import { useOdsignConnect } from './useOdsignConnect';

/**
 * Aviso da conexão parada, na lista e no Configurar envelope: reconexão necessária (inclusive a conexão antiga por token),
 * desfeita no ODSign ou conta parada lá. Administradores reconectam dali mesmo; os demais sabem a quem pedir.
 */
export function ConnectionBanner({ connection }: { connection: OdsignConnection | undefined }) {
  const connect = useOdsignConnect();
  const status = connection?.status;
  if (!connection || !status || status === 'ACTIVE') return null;
  const admin = connection.canManage;
  if (status === 'ACCOUNT_INACTIVE') {
    return (
      <Banner tone="warning" title="A conta está parada no ODSign" className="mb-4">
        {connection.reason ?? 'O ODSign suspendeu a conta.'}{' '}
        {admin
          ? 'Envios e downloads voltam sozinhos quando a conta for reativada no ODSign.'
          : 'Fale com um administrador do escritório.'}
      </Banner>
    );
  }
  const title =
    status === 'REVOKED'
      ? 'A conexão foi desfeita no ODSign'
      : admin
        ? 'Reconecte o ODSign'
        : 'A conexão com o ODSign está parada';
  return (
    <>
      <Banner
        tone="danger"
        title={title}
        className="mb-4"
        action={
          admin ? (
            <OdsignConnectButton
              size="sm"
              busy={connect.busy}
              disabled={!connection.oauthAvailable}
              onClick={() => void connect.start('connect')}
            />
          ) : undefined
        }
      >
        {admin
          ? 'Envios, downloads e eventos estão parados até reconectar. Os envelopes e os vínculos continuam aqui.'
          : 'Envios e downloads estão parados. Peça a um administrador do escritório para reconectar o ODSign.'}
      </Banner>
      {connect.dialogs}
    </>
  );
}
