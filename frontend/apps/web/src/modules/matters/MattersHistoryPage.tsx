import { ErrorCard } from '@/components/ErrorCard';
import { SearchField } from '@orvya/ui';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { Chip, EmptyState, PageHeader, Pagination, Segmented, Skeleton } from '@orvya/ui';
import { api } from '@/lib/api';
import { MovementList, useMovementActions } from './MatterHistoryTab';
import { useQuickAdd } from '@/app/quickAdd';
import { MovementModal } from './MatterSubFormModal';
import type { Movement } from './types';
import { filterChips } from './styles';

import { AddButton } from '@/components/AddButton';
interface Page {
  items: Movement[];
  nextCursor: string | null;
  total: number;
}

/** Andamentos globais (doc 01 §3.9): andamentos de todos os processos visíveis, com filtros de fonte e texto. */
export default function MattersHistoryPage() {
  const qc = useQueryClient();
  const [source, setSource] = useState<'ALL' | 'MANUAL' | 'AUTOMATIC'>('ALL');

  const [term, setTerm] = useState('');
  const [q, setQ] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const {
    query,
    rows: items,
    pagination,
  } = usePagedQuery({
    queryKey: ['movements', { source, q }],
    queryFn: (page, signal) =>
      api.get<Page>('/movements', { source, q: q ?? undefined, ...page }, { signal }),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['movements'] });
  const actions = useMovementActions(refresh);
  const quickAdd = useQuickAdd();

  return (
    <>
      <PageHeader
        title="Andamentos"
        actions={<AddButton label="Adicionar andamento" onClick={() => setAdding(true)} />}
      />
      <div className="row" style={{ marginBottom: 'var(--space-5)', gap: 'var(--space-5)' }}>
        <SearchField
          inputLabel="Pesquisar andamentos"
          value={term}
          onChange={(value) => setTerm(value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && term.trim()) {
              setQ(term.trim());
              setTerm('');
            }
          }}
          style={{ flex: 1 }}
          className="min-w-[min(100%,16rem)]"
          actions={<></>}
        />
        <Segmented
          ariaLabel="Fonte"
          value={source}
          onChange={setSource}
          options={[
            { value: 'ALL', label: 'Todos' },
            { value: 'MANUAL', label: 'Manuais' },
            { value: 'AUTOMATIC', label: 'Automáticos' },
          ]}
        />
      </div>
      {q && (
        <div className={filterChips} style={{ marginBottom: 'var(--space-5)' }}>
          {q && (
            <Chip filter onRemove={() => setQ(null)}>
              {q}
            </Chip>
          )}
        </div>
      )}
      {/* Sem quadro (Card) em volta: a lista tem a própria borda, como em Contatos e Processos. */}
      <div>
        {query.isError ? (
          <ErrorCard error={query.error} onRetry={() => query.refetch()} />
        ) : query.isLoading ? (
          <Skeleton count={5} height={20} />
        ) : items.length === 0 ? (
          <EmptyState
            illustration="history"
            title={
              q || source !== 'ALL'
                ? 'Nenhum andamento encontrado'
                : 'Acompanhe as movimentações dos seus processos'
            }
            filtered={!!q || source !== 'ALL'}
            description={
              q || source !== 'ALL' ? undefined : 'Os andamentos manuais e os dos tribunais aparecem aqui.'
            }
          />
        ) : (
          <MovementList
            onBulkComplete={refresh}
            selectionScope={{ source, q }}
            items={items}
            caption="Andamentos"
            showMatter
            query={q ?? undefined}
            onEdit={actions.edit}
            onDelete={actions.remove}
            onCreateActivity={(mv, kind) =>
              quickAdd(kind, {
                matterId: mv.matterId,
                matterLabel: mv.matter?.title,
                movementId: mv.id,
                onSaved: refresh,
              })
            }
          />
        )}
        <Pagination {...pagination} />
      </div>
      {actions.modal}
      {adding && <MovementModal onClose={() => setAdding(false)} onSaved={refresh} />}
    </>
  );
}
