import { ErrorCard } from '@/components/ErrorCard';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatMatterCourt, MATTER_STATUS_LABEL, MATTER_TYPE_LABEL } from '@orvya/shared';
import { Icon, Badge, Card, EmptyState, PageHeader, Skeleton } from '@orvya/ui';
import { api } from '@/lib/api';
import { date } from '@/lib/format';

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

/** Portal: Meus processos. */
export default function PortalMattersPage() {
  const q = useQuery({ queryKey: ['portal', 'matters'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<PortalMatter[]>('/portal/matters', undefined, { signal }) });
  return (
    <>
      <PageHeader title="Meus processos" subtitle="Acompanhe o andamento dos seus processos com o escritório." />
      {q.isLoading ? (
        <Skeleton count={3} height={72} />
      ) : q.isError ? (
        <ErrorCard title="Não foi possível carregar seus processos" error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState illustration="matters" title="Nenhum processo disponível" description="Quando o escritório vincular processos ao seu cadastro, eles aparecerão aqui." />
      ) : (
        <div className="flex flex-col gap-3">
          {q.data.map((m) => (
            <Card key={m.id} compact>
              <Link to={`/portal/matters/${m.id}`} data-slot="link" className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-normal text-primary-text">{m.title}</div>
                  <div className="text-sm text-muted-foreground">
                    Ficha {m.recordNumber} ·{' '}
                    {MATTER_TYPE_LABEL[m.type]}
                    {m.cnjFormatted ? ` · ${m.cnjFormatted}` : ''}
                    {m.actionType ? ` · ${m.actionType}` : ''}
                    {formatMatterCourt(m) ? ` · ${formatMatterCourt(m)}` : ''}
                  </div>
                  <div className="text-sm text-muted-foreground">{m.lastMovementAt ? `Última movimentação em ${date(m.lastMovementAt)}` : 'Sem movimentações registradas'}{m.sharedMovements ? ` · ${m.sharedMovements} andamento(s) compartilhado(s)` : ''}</div>
                </div>
                <div className="row">
                  <Badge tone={m.status === 'ACTIVE' ? 'success' : 'neutral'}>{MATTER_STATUS_LABEL[m.status]}</Badge>
                  <Icon name="chevron_right" size="sm" className="text-muted-foreground" aria-hidden />
                </div>
              </Link>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
