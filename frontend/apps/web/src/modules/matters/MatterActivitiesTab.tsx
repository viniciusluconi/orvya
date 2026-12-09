import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { EmptyState, FormSection, Skeleton } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { ActivityList } from '@/modules/activities/ActivityList';
import type { Activity } from '@/modules/activities/api';
import { api } from '@/lib/api';

interface Page {
  items: Activity[];
  total: number;
  nextCursor: string | null;
}

const PAGE_SIZE = 100;

/**
 * Atividades do processo em grupos, como na Área de trabalho: sem busca, sem filtros e sem paginação. Atividade
 * por processo é pouca, então a fileira de filtros da lista grande não ajudava a achar nada, só ocupava o topo da
 * aba; quem procura atividade entre processos usa a Agenda ou a Área de trabalho. Os grupos são "Em aberto"
 * (vencidas, de hoje e futuras juntas, pela data de vencimento, as vencidas primeiro), "Concluídas" e
 * "Canceladas", em accordions no `FormSection`: o de abertas começa aberto, os outros fechados, e grupo vazio não
 * aparece. Dentro de cada accordion a lista vai embutida, só com divisórias, porque o cabeçalho da seção já
 * delimita o grupo. O atalho de vencidas do resumo do processo cai aqui com as abertas expandidas e as vencidas
 * no topo, que é o que ele queria mostrar. Sem botão de adicionar na aba: o "+" duplicava o "Adicionar" do
 * cabeçalho, que é por onde se cria atividade (decisão de 08/12/2026).
 */
export function MatterActivitiesTab({ matterId }: { matterId: string }) {
  const [, setParams] = useSearchParams();
  const [showOpen, setShowOpen] = useState(true);
  const [showDone, setShowDone] = useState(false);
  const [showCanceled, setShowCanceled] = useState(false);

  // Todas as atividades do processo, página a página até acabar: são poucas, os grupos precisam de todas.
  const list = useInfiniteQuery({
    queryKey: ['activities', 'matter', matterId, 'grouped'],
    queryFn: ({ pageParam, signal }) =>
      api.get<Page>(
        '/activities',
        {
          matterId,
          status: 'ALL',
          sort: 'dueDate:asc',
          limit: PAGE_SIZE,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const open = items.filter((i) => i.status === 'OPEN');
  const done = items.filter((i) => i.status === 'DONE');
  const canceled = items.filter((i) => i.status === 'CANCELED');

  const openActivity = (id: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('activity', id);
      return next;
    });

  return (
    <div className="min-w-0">
      {list.isLoading ? (
        <Skeleton count={4} height={30} />
      ) : list.isError && !list.data ? (
        <ErrorCard error={list.error} onRetry={() => list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState compact illustration="tasks" title="Nenhuma atividade neste processo" />
      ) : (
        <>
          {open.length > 0 && (
            <FormSection
              collapsible
              title={`Em aberto (${open.length})`}
              open={showOpen}
              onOpenChange={setShowOpen}
            >
              <ActivityList plain embedded items={open} onOpen={openActivity} />
            </FormSection>
          )}
          {done.length > 0 && (
            <FormSection
              collapsible
              className="mt-6"
              title={`Concluídas (${done.length})`}
              open={showDone}
              onOpenChange={setShowDone}
            >
              <ActivityList plain embedded items={done} onOpen={openActivity} />
            </FormSection>
          )}
          {canceled.length > 0 && (
            <FormSection
              collapsible
              className="mt-6"
              title={`Canceladas (${canceled.length})`}
              open={showCanceled}
              onOpenChange={setShowCanceled}
            >
              <ActivityList plain embedded items={canceled} onOpen={openActivity} />
            </FormSection>
          )}
        </>
      )}
    </div>
  );
}
