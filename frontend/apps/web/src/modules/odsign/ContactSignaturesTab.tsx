import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, COLUMN_WIDTH, EmptyState, Icon, RowMenu, Sub } from '@orvya/ui';
import { BulkTable } from '@/components/BulkTable';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { envelopePath, ODSIGN_KEY, useOdsignConnection, type EnvelopeItem } from './api';
import { DateTimeCell, StatusCell } from './parts';
import { useEnvelopeActions } from './useEnvelopeActions';

/**
 * Aba Assinaturas do contato: envelopes do ODSign vinculados a ele (como contato do envelope ou de um destinatário),
 * com o atalho para enviar um documento para assinatura já preenchido com o contato, o menu Mais ações de cada envelope
 * (o mesmo da lista do ODSign, com anular e excluir) e as ações em lote.
 */
export function ContactSignaturesTab({ contactId }: { contactId: string }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const perms = usePerms();
  const connection = useOdsignConnection();
  const list = useQuery({
    queryKey: ['odsign', 'envelopes', 'contact', contactId],
    queryFn: ({ signal }) =>
      api.get<{ items: EnvelopeItem[]; total: number }>(
        '/odsign/envelopes',
        { contactId, period: 'all', limit: 100 },
        { signal },
      ),
  });
  const connected = !!connection.data?.connected;
  const actions = useEnvelopeActions({ connected });
  const send = (
    <Button
      icon={<Icon name="paper-plane" />}
      disabled={!connected || perms.readOnly}
      title={!connected ? 'Conecte a conta ODSign do escritório' : undefined}
      onClick={() => navigate(`/app/odsign/new?contato=${encodeURIComponent(contactId)}`)}
    >
      Enviar para assinatura
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      {/* A aba já se chama Assinaturas: só o botão, à direita, como nas demais abas do contato. */}
      <div className="flex flex-wrap items-center justify-end gap-3">{send}</div>
      {connection.isSuccess && !connected && (
        <Banner tone="info" title="A conta ODSign do escritório não está conectada">
          {connection.data?.canManage ? (
            <>
              Conecte em <Link to="/app/odsign/settings">Configurações do ODSign</Link> para enviar documentos
              para assinatura.
            </>
          ) : (
            'Peça a um administrador do escritório para conectar a conta ODSign.'
          )}
        </Banner>
      )}
      <BulkTable<EnvelopeItem>
        caption="Envelopes do contato"
        rows={list.data?.items ?? []}
        rowKey={(e) => e.id}
        // As mesmas ações em lote da lista do ODSign.
        getRowLabel={(e) => e.subject}
        bulkActions={actions.bulk}
        selectionScope={contactId}
        onBulkComplete={() => qc.invalidateQueries({ queryKey: ODSIGN_KEY })}
        loading={list.isLoading}
        error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
        onRowClick={(e) => navigate(envelopePath(e.id))}
        rowLabel={(e) => `Abrir envelope ${e.subject}`}
        actionsVisibility="always"
        actions={(e) => <RowMenu items={actions.menu(e)} label={`Mais ações de ${e.subject}`} />}
        columns={[
          {
            key: 'subject',
            header: 'Nome',
            render: (e) => (
              <>
                <span className="font-medium">{e.subject}</span>
                <Sub>{e.recipientsText ? `Para: ${e.recipientsText}` : ''}</Sub>
              </>
            ),
          },
          {
            key: 'status',
            header: 'Estado',
            width: COLUMN_WIDTH.status,
            render: (e) => <StatusCell e={e} />,
          },
          {
            key: 'updated',
            header: 'Última alteração',
            width: COLUMN_WIDTH.dateTime,
            render: (e) => <DateTimeCell value={e.updatedAt} />,
          },
          {
            key: 'doc',
            header: 'No Orvya',
            width: 140,
            hideBelow: 'lg',
            render: (e) =>
              e.signedDocumentId ? (
                <span className="inline-flex items-center gap-1 text-success">
                  <Icon name="check-circle" size="xs" aria-hidden />
                  Documento guardado
                </span>
              ) : (
                '—'
              ),
          },
        ]}
        empty={<EmptyState compact illustration="documents" title="Nenhum envelope vinculado" />}
      />
      {actions.dialogs}
    </div>
  );
}
