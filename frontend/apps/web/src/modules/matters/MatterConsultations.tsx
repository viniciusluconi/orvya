import { Link } from 'react-router-dom';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { Card, EmptyState, Pagination, Skeleton } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
interface Row {
  id: string;
  subject: string;
  lastNoteAt: string | null;
}
/** Atendimentos do processo em lista compacta (coluna lateral da visão geral). Sem o "+" de adicionar no
 * cartão: ele duplicava o "Adicionar" do cabeçalho, que já cria atendimento (decisão de 08/12/2026). */
export function MatterConsultations({ matterId }: { matterId: string }) {
  const { query, pagination } = usePagedQuery({
    queryKey: ['consultations', 'matter', matterId],
    queryFn: (page, signal) =>
      api.get<{ items: Row[]; nextCursor: string | null; total: number }>(
        '/consultations',
        { matterId, ...page },
        { signal },
      ),
  });
  const rows = query.data?.items ?? [];
  return (
    <Card title="Atendimentos">
      {query.isLoading ? (
        <Skeleton count={2} height={36} />
      ) : query.isError && !query.data ? (
        <ErrorCard error={query.error} onRetry={() => query.refetch()} />
      ) : rows.length ? (
        <ul className="m-0 list-none divide-y divide-border p-0">
          {rows.map((r) => (
            <li key={r.id} className="py-2.5 first:pt-0 last:pb-0 [overflow-wrap:anywhere]">
              <Link to={`/app/consultations/${r.id}`}>{r.subject}</Link>
              <span className="block text-xs text-muted-foreground">
                {r.lastNoteAt ? `Último registro em ${dateTime(r.lastNoteAt)}` : 'Sem registros'}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState compact illustration="consultations" title="Nenhum atendimento vinculado" />
      )}
      <Pagination {...pagination} />
    </Card>
  );
}
