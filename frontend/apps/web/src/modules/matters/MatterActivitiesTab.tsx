import { useSearchParams } from 'react-router-dom';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  DateInput,
  Dropdown,
  EmptyState,
  Pagination,
  SearchField,
  Select,
  Skeleton,
  TableCount,
} from '@orvya/ui';
import { ACTIVITY_TYPE_LABEL, ALL_ACTIVITY_TYPES, PRIORITY_LABEL, PRIORITY_LEVELS } from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { ActivityList } from '@/modules/activities/ActivityList';
import type { Activity } from '@/modules/activities/api';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { useDebounced } from '@/lib/useDebounced';
import type { QuickAddKind } from '@/app/quickAdd';
import { SectionAction } from '@/components/SectionAction';
import { plural } from './types';

interface Page {
  items: Activity[];
  total: number;
  nextCursor: string | null;
}
export function MatterActivitiesTab({
  matterId,
  onAdd,
}: {
  matterId: string;
  onAdd: (k: QuickAddKind) => void;
}) {
  const perms = usePerms();
  const [params, setParams] = useSearchParams();
  const set = (key: string, value: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  // Abre com todas as situações (em aberto, vencidas, concluídas e canceladas) visíveis.
  const status = params.get('activityStatus') ?? 'ALL';
  const term = params.get('activityQ') ?? '';
  const q = useDebounced(term);
  const type = params.get('activityType') ?? '';
  const priority = params.get('activityPriority') ?? '';
  const from = params.get('activityFrom') ?? '';
  const to = params.get('activityTo') ?? '';
  const sort = params.get('activitySort') ?? 'dueDate:asc';
  const filters = {
    matterId,
    status,
    types: type || undefined,
    priority: priority || undefined,
    from: from || undefined,
    to: to || undefined,
    q: q || undefined,
    sort,
  };
  const { query, pagination } = usePagedQuery({
    queryKey: ['activities', 'matter', filters],
    queryFn: (page, signal) =>
      api.get<Page>('/activities', { ...filters, ...page }, { signal }),
  });
  const items = query.data?.items ?? [];
  const filtered = status !== 'ALL' || !!(q || type || priority || from || to);
  // Inclui o Registro, que só existe aqui (texto livre, sem conclusão nem prazo).
  const types = ALL_ACTIVITY_TYPES.filter((t) => perms.canCreateActivity(t));
  return (
    <div className="min-w-0">
      <div className="page-toolbar mb-4">
        <SearchField
          inputLabel="Pesquisar atividades do processo"
          value={term}
          onChange={(value) => set('activityQ', value)}
          onClear={() => set('activityQ', '')}
        />
        <Select
          aria-label="Situação das atividades"
          value={status}
          onChange={(e) => set('activityStatus', e.target.value)}
          options={[
            { value: 'ALL', label: 'Todas' },
            { value: 'OPEN', label: 'Em aberto' },
            { value: 'OVERDUE', label: 'Vencidas' },
            { value: 'DONE', label: 'Concluídas' },
            { value: 'CANCELED', label: 'Canceladas' },
          ]}
        />
        <Select
          aria-label="Tipo de atividade"
          value={type}
          onChange={(e) => set('activityType', e.target.value)}
          options={[
            { value: '', label: 'Todos os tipos' },
            ...ALL_ACTIVITY_TYPES.map((t) => ({ value: t, label: ACTIVITY_TYPE_LABEL[t] })),
          ]}
        />
        <Select
          aria-label="Prioridade das atividades"
          value={priority}
          onChange={(e) => set('activityPriority', e.target.value)}
          options={[
            { value: '', label: 'Todas as prioridades' },
            ...PRIORITY_LEVELS.map((level) => ({ value: String(level), label: PRIORITY_LABEL[level] })),
          ]}
        />
        <DateInput
          aria-label="Atividades a partir de"
          placeholder="A partir de"
          value={from || null}
          onChange={(v) => set('activityFrom', v ?? '')}
        />
        <DateInput
          aria-label="Atividades até"
          placeholder="Até"
          value={to || null}
          onChange={(v) => set('activityTo', v ?? '')}
        />
        {/* Ordem depois dos filtros (situação, tipo, prioridade e período), antes da ação. */}
        <Select
          aria-label="Ordenar atividades"
          value={sort}
          onChange={(e) => set('activitySort', e.target.value)}
          options={[
            { value: 'dueDate:asc', label: 'Data: próximas primeiro' },
            { value: 'priority:desc', label: 'Prioridade: alta primeiro' },
            { value: 'createdAt:desc', label: 'Mais recentes' },
          ]}
        />
        {types.length > 0 && (
          <div className="ml-auto">
            <Dropdown
              align="end"
              trigger={(p) => (
                <SectionAction icon="plus" label="Adicionar atividade" {...p} />
              )}
              items={types.map((t) => ({ label: ACTIVITY_TYPE_LABEL[t], onClick: () => onAdd(t) }))}
            />
          </div>
        )}
      </div>
      {query.isLoading ? (
        <Skeleton count={4} height={30} />
      ) : query.isError && !query.data ? (
        <ErrorCard error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <>
          {items.length > 0 && <TableCount>{plural(query.data?.total ?? items.length, 'atividade', 'atividades')}</TableCount>}
          {items.length ? (
            <ActivityList
              items={items}
              onOpen={(id) =>
                setParams((previous) => {
                  const next = new URLSearchParams(previous);
                  next.set('activity', id);
                  return next;
                })
              }
            />
          ) : (
            <EmptyState
              compact
              illustration="tasks"
              title="Nenhuma atividade encontrada"
              description={filtered ? 'Ajuste os filtros.' : undefined}
            />
          )}
          <Pagination {...pagination} />
        </>
      )}
    </div>
  );
}
