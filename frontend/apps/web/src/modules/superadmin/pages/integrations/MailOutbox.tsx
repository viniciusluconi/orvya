import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, COLUMN_WIDTH, FilterButton, Pagination, SearchBox, Sub, Table, Toolbar, useToast, type Column, type FilterGroup } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { adminListing, apiQuery, StatusBadge, TenantLink, useQueryFilters, useSaPerms, type AdminPage } from '../../ui';

interface MailRow {
  id: string;
  to: string;
  subject: string | null;
  template: string;
  status: string;
  error: string | null;
  attempts: number;
  sentAt: string | null;
  createdAt: string;
  tenant: { id: string; name: string } | null;
}
type MailPage = AdminPage<MailRow> & { summary: { failed: number; pending: number } };

const STATUS: Record<string, { label: string; badge: string }> = {
  FAILED: { label: 'Falhou', badge: 'FAILED' },
  QUEUED: { label: 'Na fila', badge: 'QUEUED' },
  SENDING: { label: 'Enviando', badge: 'RUNNING' },
  SENT: { label: 'Enviado', badge: 'ACTIVE' },
  CANCELED: { label: 'Cancelado', badge: 'DISABLED' },
};
const FILTERS = { status: '', q: '' };
const KEEP = ['tab', 'section'] as const;

/** E-mails enviados pela plataforma (sem o conteúdo), com reenvio dos que falharam. */
export function MailOutbox() {
  const f = useQueryFilters(FILTERS, KEEP);
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const { tab: _tab, ...filters } = f.values as typeof f.values & { tab?: string };
  const query = apiQuery(filters);
  const q = useQuery({
    queryKey: ['sa', 'integrations', 'smtp', 'messages', query],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<MailPage>('/superadmin/integrations/smtp/messages', query, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const retry = useMutation({
    mutationFn: (id: string) => api.post(`/superadmin/integrations/smtp/messages/${id}/retry`),
    onMutate: () => toast.loading('Devolvendo o e-mail à fila…'),
    onSuccess: (_r, _v, id) => {
      toast.success('E-mail devolvido à fila de envio.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'integrations', 'smtp', 'messages'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const columns: Column<MailRow>[] = [
    { key: 'date', header: 'Data', width: COLUMN_WIDTH.dateTime, render: (row) => <span className="whitespace-nowrap">{dateTime(row.createdAt)}</span> },
    { key: 'to', header: 'Destinatário', render: (row) => <span className="block lg:min-w-56">{row.to}{row.tenant && <Sub><TenantLink tenant={row.tenant} /></Sub>}</span> },
    { key: 'subject', header: 'Assunto', render: (row) => row.subject || row.template },
    {
      key: 'status', header: 'Situação', width: COLUMN_WIDTH.status,
      render: (row) => <StatusBadge kind="generic" status={STATUS[row.status]?.badge ?? row.status} label={STATUS[row.status]?.label ?? row.status} />,
    },
    { key: 'detail', header: 'Detalhe', render: (row) => (row.error ? <span className="small text-destructive" title={row.error}>{row.error}</span> : row.sentAt ? <span className="small muted">Enviado em {dateTime(row.sentAt)}</span> : <span className="small muted">—</span>) },
    { key: 'attempts', header: 'Tentativas', width: COLUMN_WIDTH.number, align: 'right', render: (row) => row.attempts },
  ];
  const summary = q.data?.summary;
  // O que pede ação (e-mails com falha, que podem ser reenviados) aparece na própria opção do filtro.
  const counts: Record<string, number | undefined> = { FAILED: summary?.failed };
  const filterGroups: FilterGroup[] = [{ key: 'status', title: 'Situação', allLabel: 'Todas', options: Object.entries(STATUS).map(([value, item]) => ({ value, label: item.label, count: counts[value] })) }];
  const listing = adminListing(q, f, { title: 'Nenhum e-mail encontrado.', illustration: 'inbox' });
  // Dentro do cartão "Mensagens enviadas" (sem respiro lateral): a barra e a paginação recuperam o recuo do cartão.
  return (
    <>
      <div className="px-5">
        <Toolbar>
          <FilterButton title="Filtros dos e-mails" groups={filterGroups} value={f.values} onApply={(next) => f.set(next)} />
          <SearchBox type="search" inputLabel="Buscar por destinatário ou assunto" placeholder="Destinatário ou assunto" value={f.values.q} onCommit={(value) => f.set({ q: value })} />
          {f.hasFilters && <Button variant="link" size="sm" onClick={f.clear}>Limpar filtros</Button>}
        </Toolbar>
      </div>
      <Table<MailRow>
        caption="E-mails enviados pela plataforma"
        {...listing.table}
        rowKey={(row) => row.id}
        columns={columns}
        actionsVisibility="always"
        actions={(row) => (canWrite && row.status === 'FAILED' ? <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(row.id)}>Reenviar</Button> : null)}
      />
      {listing.pagination && <div className="px-5"><Pagination {...listing.pagination} /></div>}
    </>
  );
}
