import { ErrorCard } from '@/components/ErrorCard';
import { useQuery } from '@tanstack/react-query';
import { Card, EmptyState, PageHeader, Skeleton } from '@orvya/ui';
import type { PortalNewsItem } from '@orvya/shared';
import { api } from '@/lib/api';
import { date } from '@/lib/format';

/** Portal: Novidades (GlobalSetting `portal.news` + comunicados do escritório `portal.news.<tenantId>`). */
export default function PortalNewsPage() {
  const q = useQuery({ queryKey: ['portal', 'news'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<PortalNewsItem[]>('/portal/news', undefined, { signal }) });
  return (
    <>
      <PageHeader title="Novidades" subtitle="Comunicados do escritório e novidades do Portal do Cliente." />
      {q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? (
        <Skeleton count={3} height={64} />
      ) : !q.data?.length ? (
        <EmptyState illustration="notifications" title="Nenhuma novidade no momento" description="Os comunicados do Portal do Cliente aparecem aqui quando forem publicados." />
      ) : (
        <div className="flex flex-col gap-3">
          {q.data.map((n) => (
            <Card key={n.id ?? n.title} title={n.title} meta={n.date ? date(n.date) : undefined}>
              <div className="flex flex-col gap-1">
                <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{n.body}</p>
                {n.link && (
                  <a href={n.link} target="_blank" rel="noopener noreferrer">
                    Saiba mais
                  </a>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
