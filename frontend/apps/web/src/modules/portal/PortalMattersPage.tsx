import { ErrorCard } from '@/components/ErrorCard';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatMatterCourt, MATTER_STATUS_LABEL, MATTER_TYPE_LABEL } from '@orvya/shared';
import { Icon, Badge, Card, EmptyState, PageHeader, Pagination, Skeleton } from '@orvya/ui';
import { api } from '@/lib/api';
import { date, plural } from '@/lib/format';
import { useBackendSince } from '@/lib/lookups';
import { offsetCursor, usePagedQuery, type CursorPage } from '@/lib/usePagedQuery';

interface PortalMatter {
  id: string;
  recordNumber: string;
  title: string;
  type: 'LAWSUIT' | 'CASE';
  status: 'ACTIVE' | 'CLOSED';
  cnjFormatted: string | null;
  actionType: string | null;
  courtDivision: string | null;
  courtForum: string | null;
  courtBranch: string | null;
  lastMovementAt: string | null;
  sharedMovements: number;
}

interface PortalDocument {
  id: string;
  kind: string;
  description: string;
  createdAt: string;
}

/**
 * Documentos compartilhados fora de um processo (ligados só ao cadastro do cliente ou a um atendimento). Os dos processos
 * ficam na página de cada processo. A rota existe a partir da API 1.1.4; antes dela o cartão não aparece.
 */
function OtherDocuments() {
  const available = useBackendSince('1.1.4');
  const q = useQuery({
    queryKey: ['portal', 'documents'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PortalDocument[]>('/portal/documents', undefined, { signal }),
    enabled: available,
    retry: false,
  });
  if (!q.data?.length) return null;
  return (
    <Card title="Outros documentos" meta="Sem ligação com um processo." wrapperClassName="mt-6">
      <ul className="m-0 flex list-none flex-col gap-4 p-0">
        {q.data.map((doc) => (
          <li
            key={doc.id}
            className="min-w-0 border-l-3 border-border dark:border-accent pl-3 [overflow-wrap:anywhere]"
          >
            <a
              href={`/api/v1/portal/documents/${doc.id}/download`}
              target="_blank"
              rel="noopener noreferrer"
              className="row"
            >
              {doc.kind === 'LINK' ? (
                <Icon name="external-link" size="xs" aria-hidden />
              ) : (
                <Icon name="download" size="xs" aria-hidden />
              )}
              {doc.description}
            </a>
            <div className="text-sm text-muted-foreground">{date(doc.createdAt)}</div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * Página da lista. A API pagina a partir da versão com `limit` em /portal/matters; antes dela devolve a lista toda,
 * que é fatiada aqui com o mesmo formato.
 */
async function fetchMatters(
  page: { limit: number; cursor: string | undefined },
  signal: AbortSignal,
  offset: number,
): Promise<CursorPage<PortalMatter>> {
  const res = await api.get<PortalMatter[] | CursorPage<PortalMatter>>('/portal/matters', page, { signal });
  if (!Array.isArray(res)) return res;
  const end = offset + page.limit;
  return {
    items: res.slice(offset, end),
    total: res.length,
    nextCursor: end < res.length ? offsetCursor(end) : null,
  };
}

/** Portal: Meus processos (30 por página, página na URL), com os documentos compartilhados fora dos processos. */
export default function PortalMattersPage() {
  const {
    query: q,
    rows,
    pagination,
  } = usePagedQuery({
    queryKey: ['portal', 'matters'],
    paginationKey: 'matters',
    queryFn: fetchMatters,
  });
  // Sempre 30 por página: o portal não oferece a escolha de linhas.
  const pager = { ...pagination, onPageSize: undefined };
  return (
    <>
      <PageHeader title="Meus processos" />
      {q.isLoading ? (
        <Skeleton count={3} height={72} />
      ) : q.isError ? (
        <ErrorCard
          title="Não foi possível carregar seus processos."
          error={q.error}
          onRetry={() => q.refetch()}
        />
      ) : !rows.length ? (
        <EmptyState
          illustration="matters"
          title="Nenhum processo disponível"
          description="Aparecem aqui quando o escritório vinculá-los ao seu cadastro."
        />
      ) : (
        <div>
          <div className="flex flex-col gap-3">
            {rows.map((m) => (
              <Card key={m.id} compact>
                <Link
                  to={`/portal/matters/${m.id}`}
                  data-slot="link"
                  className="flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <div className="text-sm font-medium text-primary-text">{m.title}</div>
                    <div className="text-sm text-muted-foreground">
                      Ficha {m.recordNumber} · {MATTER_TYPE_LABEL[m.type]}
                      {m.cnjFormatted ? ` · ${m.cnjFormatted}` : ''}
                      {m.actionType ? ` · ${m.actionType}` : ''}
                      {formatMatterCourt(m) ? ` · ${formatMatterCourt(m)}` : ''}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {m.lastMovementAt
                        ? `Último andamento em ${date(m.lastMovementAt)}`
                        : 'Sem movimentações registradas'}
                      {m.sharedMovements
                        ? ` · ${plural(m.sharedMovements, 'andamento compartilhado', 'andamentos compartilhados')}`
                        : ''}
                    </div>
                  </div>
                  <div className="row">
                    <Badge tone={m.status === 'ACTIVE' ? 'success' : 'neutral'}>
                      {MATTER_STATUS_LABEL[m.status]}
                    </Badge>
                    <Icon name="angle-right" size="sm" className="text-muted-foreground" aria-hidden />
                  </div>
                </Link>
              </Card>
            ))}
          </div>
          <Pagination {...pager} />
        </div>
      )}
      <OtherDocuments />
    </>
  );
}
