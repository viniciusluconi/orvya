import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, PageHeader, Tabs } from '@orvya/ui';
import { FileCheck, HistoryIcon, Merge } from '@orvya/ui/icons';
import { api } from '@/lib/api';
import { ErrorCard } from '../../ui';
import { integrationPath, type ReviewsTab } from '../../paths';
import { useUrlTab } from '../../kit';
import { ReviewDrawer } from './ReviewDrawer';
import { ReviewBlockers } from './reviewActions';
import { HistoryTab } from './HistoryTab';
import { RepositoryTab, useRepository } from './RepositoryTab';
import { TargetsTab } from './TargetsTab';
import { targetSituation, type ReviewCatalog } from './reviewTypes';

const TABS: readonly ReviewsTab[] = ['targets', 'history', 'repository'];

/**
 * Revisões por IA, numa área própria do menu: os alvos (design system, módulos e integrações) com a situação da última
 * revisão, o histórico de todas as revisões e o repositório, onde as alterações deixadas pelas revisões são
 * commitadas e enviadas ao GitHub. Pré-requisitos e a revisão em andamento aparecem no topo, acima das abas.
 */
export default function ReviewsPage() {
  const [tab, setTab] = useUrlTab<ReviewsTab>(TABS, 'targets', ['q', 'situation', 'kind', 'status', 'target']);
  const [review, setReview] = useState<string | null>(null);
  const catalog = useQuery({
    queryKey: ['sa', 'reviews', 'catalog'],
    queryFn: ({ signal }) => api.get<ReviewCatalog>('/superadmin/reviews/catalog', undefined, { signal }),
    refetchInterval: (query) => (query.state.data?.running ? 10_000 : false),
  });
  const repository = useRepository();
  const c = catalog.data;
  const running = c?.running ?? null;
  const runningName = running ? c?.targets.find((t) => t.key === running.key)?.name ?? running.key : null;
  const attention = (c?.targets ?? []).filter((t) => targetSituation(t) === 'attention').length;
  const pending = repository.data?.repository?.pending ?? 0;
  return (
    <>
      <PageHeader
        title="Revisões por IA"
        subtitle={c ? `Revisão do código de cada módulo, integração e do design system, com correções e verificações. IA: ${c.settings.modelLabel}, esforço ${c.settings.effort}.` : 'Revisão do código de cada módulo, integração e do design system, com correções e verificações.'}
        actions={<Button variant="outline" asChild><Link to={integrationPath('anthropic')} className="no-underline">Configurar IA</Link></Button>}
      />
      <ReviewBlockers catalog={c} />
      {running && (
        <div className="mb-4">
          <Banner
            tone="info"
            title={`Revisão em andamento: ${runningName}`}
            action={<Button size="sm" variant="outline" onClick={() => setReview(running.id)}>Acompanhar</Button>}
          >
            {running.status === 'QUEUED' ? 'Na fila, aguardando o executor de revisões.' : 'O relatório mostra o registro ao vivo e permite cancelar.'}
          </Banner>
        </div>
      )}
      <Tabs<ReviewsTab>
        ariaLabel="Revisões por IA"
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          {
            key: 'targets', label: 'Alvos', icon: <FileCheck />, count: c?.targets.length,
            status: running ? { tone: 'info', label: 'Revisão em andamento' } : attention ? { tone: 'danger', label: `${attention} alvo(s) precisam de atenção` } : null,
          },
          { key: 'history', label: 'Histórico', icon: <HistoryIcon /> },
          { key: 'repository', label: 'Repositório', icon: <Merge />, count: pending || undefined },
        ]}
      />
      {tab === 'repository' ? <RepositoryTab />
        : catalog.isError && !c ? <ErrorCard error={catalog.error} onRetry={catalog.refetch} />
          : tab === 'history' ? <HistoryTab catalog={c} onOpen={setReview} />
            : <TargetsTab catalog={c} loading={catalog.isLoading} onOpen={setReview} />}
      <ReviewDrawer reviewId={review} onClose={() => setReview(null)} />
    </>
  );
}
