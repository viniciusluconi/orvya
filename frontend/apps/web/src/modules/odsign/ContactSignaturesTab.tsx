import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, COLUMN_WIDTH, EmptyState, Icon, Sub, Table } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { envelopePath, useOdsignConnection, type EnvelopeItem } from './api';
import { DateTimeCell, StatusCell } from './parts';

/**
 * Aba Assinaturas do contato: envelopes do ODSign vinculados a ele (como contato do envelope ou de um destinatário),
 * com o atalho para enviar um documento para assinatura já preenchido com o contato.
 */
export function ContactSignaturesTab({ contactId }: { contactId: string }) {
  const navigate = useNavigate();
  const perms = usePerms();
  const connection = useOdsignConnection();
  const list = useQuery({
    queryKey: ['odsign', 'envelopes', 'contact', contactId],
    queryFn: ({ signal }) => api.get<{ items: EnvelopeItem[]; total: number }>('/odsign/envelopes', { contactId, period: 'all', limit: 100 }, { signal }),
  });
  const connected = !!connection.data?.connected;
  const send = (
    <Button icon={<Icon name="send" />} disabled={!connected || perms.readOnly} title={!connected ? 'Conecte a conta ODSign do escritório' : undefined} onClick={() => navigate(`/app/odsign/new?contato=${encodeURIComponent(contactId)}`)}>
      Enviar para assinatura
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 font-heading text-lg font-semibold">Assinaturas no ODSign</h2>
        {send}
      </div>
      {connection.isSuccess && !connected && (
        <Banner tone="info" title="A conta ODSign do escritório não está conectada">
          {connection.data?.canManage ? <>Conecte em <Link to="/app/odsign/settings">ODSign › Configurações</Link> para enviar documentos para assinatura.</> : 'Peça a um administrador do escritório para conectar a conta ODSign.'}
        </Banner>
      )}
      <Table<EnvelopeItem>
        caption="Envelopes do contato"
        rows={list.data?.items ?? []}
        rowKey={(e) => e.id}
        loading={list.isLoading}
        error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
        onRowClick={(e) => navigate(envelopePath(e.id))}
        rowLabel={(e) => `Abrir envelope ${e.subject}`}
        columns={[
          { key: 'subject', header: 'Nome', width: COLUMN_WIDTH.primary, render: (e) => <><span>{e.subject}</span><Sub>{e.recipientsText ? `Para: ${e.recipientsText}` : ''}</Sub></> },
          { key: 'status', header: 'Estado', render: (e) => <StatusCell e={e} /> },
          { key: 'updated', header: 'Última alteração', width: COLUMN_WIDTH.dateTime, render: (e) => <DateTimeCell value={e.updatedAt} /> },
          { key: 'doc', header: 'No Orvya', width: 140, hideBelow: 'lg', render: (e) => (e.signedDocumentId ? <span className="inline-flex items-center gap-1 text-success"><Icon name="check_circle" size="xs" filled aria-hidden />Documento guardado</span> : '—') },
        ]}
        empty={<EmptyState compact illustration="documents" title="Nenhum envelope vinculado" description="Os documentos enviados para assinatura com este contato aparecem aqui." action={connected ? send : undefined} />}
      />
    </div>
  );
}
