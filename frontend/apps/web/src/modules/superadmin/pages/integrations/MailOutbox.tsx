import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  COLUMN_WIDTH,
  Pagination,
  SearchBox,
  Sub,
  Table,
  Toolbar,
  useToast,
  type BadgeTone,
  type Column,
  type FilterGroup,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { adminListing, apiQuery, TenantLink, useQueryFilters, useSaPerms, type AdminPage } from '../../ui';
import { FilterSectionLayout } from '../../kit';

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

/** Situação do e-mail: rótulo e o tom do Badge (as mesmas cores de antes, sem códigos de status de outras entidades). */
const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  FAILED: { label: 'Falhou', tone: 'danger' },
  QUEUED: { label: 'Na fila', tone: 'info' },
  SENDING: { label: 'Enviando', tone: 'info' },
  SENT: { label: 'Enviado', tone: 'success' },
  CANCELED: { label: 'Cancelado', tone: 'danger' },
  BOUNCED: { label: 'Devolvido', tone: 'danger' },
};
const FILTERS = { status: '', q: '' };
/** A situação fica no menu lateral, não nos filtros: como a aba, não conta como filtro e "Limpar filtros" a mantém. */
const KEEP = ['tab', 'section', 'status'] as const;

/** E-mails enviados pela plataforma (sem o conteúdo), por situação no menu lateral, com reenvio dos que falharam. */
export function MailOutbox() {
  const f = useQueryFilters(FILTERS, KEEP);
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const { tab: _tab, ...filters } = f.values as typeof f.values & { tab?: string };
  const query = apiQuery(filters);
  const q = useQuery({
    queryKey: ['sa', 'integrations', 'smtp', 'messages', query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<MailPage>('/superadmin/integrations/smtp/messages', query, { signal }),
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
    {
      key: 'date',
      header: 'Data',
      width: COLUMN_WIDTH.dateTime,
      render: (row) => <span className="whitespace-nowrap">{dateTime(row.createdAt)}</span>,
    },
    {
      key: 'to',
      header: 'Destinatário',
      render: (row) => (
        <span className="block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] lg:min-w-56">
          {row.to}
          {row.tenant && (
            <Sub>
              <TenantLink tenant={row.tenant} />
            </Sub>
          )}
        </span>
      ),
    },
    { key: 'subject', header: 'Assunto', render: (row) => row.subject || row.template },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (row) => (
        <Badge tone={STATUS[row.status]?.tone ?? 'neutral'}>{STATUS[row.status]?.label ?? row.status}</Badge>
      ),
    },
    {
      key: 'detail',
      header: 'Detalhe',
      render: (row) =>
        row.error ? (
          <span
            className="small text-destructive max-lg:min-w-0 max-lg:[overflow-wrap:anywhere]"
            title={row.error}
          >
            {row.error}
          </span>
        ) : row.sentAt ? (
          <span className="small muted">Enviado em {dateTime(row.sentAt)}</span>
        ) : (
          <span className="small muted">—</span>
        ),
    },
    {
      key: 'attempts',
      header: 'Tentativas',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (row) => row.attempts,
    },
  ];
  const summary = q.data?.summary;
  // O que pede ação (e-mails com falha, que podem ser reenviados) aparece no próprio item do menu lateral.
  const counts: Record<string, number | undefined> = { FAILED: summary?.failed };
  const statusGroup: FilterGroup = {
    key: 'status',
    title: 'Situação',
    allLabel: 'Todas as situações',
    options: Object.entries(STATUS).map(([value, item]) => ({
      value,
      label: item.label,
      count: counts[value],
    })),
  };
  const listing = adminListing(q, f, { title: 'Nenhum e-mail encontrado', illustration: 'inbox' });
  // Dentro do cartão "E-mails enviados pelo Orvya" (sem respiro lateral): o menu da situação, a barra, a tabela e a
  // paginação recuperam juntos o recuo do cartão.
  return (
    <div className="px-5">
      <FilterSectionLayout
        group={statusGroup}
        value={f.values.status}
        onChange={(status) => f.set({ status })}
      >
        <Toolbar>
          <SearchBox
            inputLabel="Buscar por destinatário ou assunto"
            placeholder="Destinatário ou assunto"
            value={f.values.q}
            onCommit={(value) => f.set({ q: value })}
          />
          {f.hasFilters && (
            <Button variant="link" size="sm" onClick={f.clear}>
              Limpar filtros
            </Button>
          )}
        </Toolbar>
        <Table<MailRow>
          caption="E-mails enviados pela plataforma"
          {...listing.table}
          rowKey={(row) => row.id}
          columns={columns}
          actionsVisibility="always"
          actions={(row) =>
            canWrite && row.status === 'FAILED' ? (
              <Button
                size="sm"
                variant="outline"
                disabled={retry.isPending}
                onClick={() => retry.mutate(row.id)}
              >
                Reenviar
              </Button>
            ) : null
          }
        />
        {listing.pagination && <Pagination {...listing.pagination} />}
      </FilterSectionLayout>
    </div>
  );
}
