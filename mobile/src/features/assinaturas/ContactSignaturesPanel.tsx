import { ListHeader, PagedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { usePerms } from '@/lib/auth';
import { AccountNotice, isActivated, NotActivated, SignaturesUnavailable } from './AccountNotice';
import { EnvelopeRow } from './EnvelopeRow';
import { useEnvelopeList, useSignatureConnection } from './queries';
import { useEnvelopeActions } from './useEnvelopeActions';

/** Documentos enviados para assinatura de um contato. Ocupa a área que recebe e rola sozinho. */
export function ContactSignaturesPanel({ contactId }: { contactId: string }) {
  const enabled = usePerms().feature('odsign');
  const connection = useSignatureConnection();
  const list = useEnvelopeList({ contactId }, enabled);
  useRefetchOnFocus(list.query);
  const actions = useEnvelopeActions({ connected: !!connection.data?.connected });
  const paused = connection.data?.status && connection.data.status !== 'ACTIVE';

  if (!enabled) return <SignaturesUnavailable />;
  return (
    <>
      <PagedList
        list={list}
        header={
          paused ? (
            <ListHeader>
              <AccountNotice connection={connection.data} />
            </ListHeader>
          ) : undefined
        }
        renderItem={(envelope) => <EnvelopeRow envelope={envelope} actions={actions} hideContact />}
        empty={
          connection.data && !isActivated(connection.data) ? (
            <NotActivated connection={connection.data} />
          ) : (
            <EmptyState illustration="documents" title="Nenhum envelope vinculado" />
          )
        }
      />
      {actions.dialogs}
    </>
  );
}
