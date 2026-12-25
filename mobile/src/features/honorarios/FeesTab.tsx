import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { EXPENSE_STATUS_LABEL, HONORARY_STATUS_LABEL } from '@orvya/shared';
import { ListHeader, PagedList } from '@/components/Screen';
import { SelectField } from '@/components/Select';
import { EmptyState } from '@/components/States';
import { Segmented } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { FilterSheet, SearchToolbar } from '@/components/Toolbar';
import { openForm } from '@/features/comum/context';
import { usePerms } from '@/lib/auth';
import { plural } from '@/lib/format';
import { space } from '@/theme';
import { ExpenseRow, HonoraryRow } from './FeeRow';
import { useBillingSummary, useFees } from './queries';
import { RestrictedFees } from './RestrictedFees';
import { statusOf } from './rules';
import type { Expense, ExpenseType, FeeKind, Honorary } from './types';

interface Filters {
  q: string;
  status: string | null;
}
const CLEARED: Filters = { q: '', status: null };

interface ListConfig {
  search: string;
  filters: string;
  empty: string;
  count: [one: string, many: string];
  /** Situações do filtro. Adiantamento tem uma só, e o filtro não aparece. */
  statuses: string[];
}

const HONORARIES: ListConfig = {
  search: 'Pesquisar honorários',
  filters: 'Filtros dos honorários',
  empty: 'Nenhum honorário encontrado',
  count: ['honorário', 'honorários'],
  statuses: Object.keys(HONORARY_STATUS_LABEL),
};

const EXPENSES: Record<ExpenseType, ListConfig> = {
  CLIENT_EXPENSE: {
    search: 'Pesquisar despesas',
    filters: 'Filtros das despesas',
    empty: 'Nenhuma despesa encontrada',
    count: ['despesa', 'despesas'],
    statuses: Object.keys(EXPENSE_STATUS_LABEL).filter((status) => status !== 'ADVANCED'),
  },
  ADVANCE: {
    search: 'Pesquisar adiantamentos',
    filters: 'Filtros dos adiantamentos',
    empty: 'Nenhum adiantamento encontrado',
    count: ['adiantamento', 'adiantamentos'],
    statuses: [],
  },
};

/** Honorários ou despesas do escritório, com pesquisa e filtros: aba do Financeiro. Ocupa a área que recebe e rola sozinha. */
export function FeesTab({ kind }: { kind: FeeKind }) {
  const perms = usePerms();
  return perms.can('honoraries.access') ? <FeeList key={kind} kind={kind} /> : <RestrictedFees />;
}

function FeeList({ kind }: { kind: FeeKind }) {
  const perms = usePerms();
  const [type, setType] = useState<ExpenseType>('CLIENT_EXPENSE');
  const [filters, setFilters] = useState(CLEARED);
  const [filtering, setFiltering] = useState(false);
  const honoraries = kind === 'honoraries';
  const config = honoraries ? HONORARIES : EXPENSES[type];
  const summary = useBillingSummary();
  const list = useFees(kind, { ...filters, kind: honoraries ? undefined : type });
  const refresh = () => Promise.all([summary.refetch(), list.query.refetch()]);

  // Primeiro uso: nada lançado ainda, em nenhuma das listas.
  const launched = summary.data;
  if (launched && launched.honoraries.count + launched.expenses.count + launched.advances.count === 0)
    return (
      <PagedList
        list={{ ...list, items: [] }}
        onRefresh={refresh}
        renderItem={() => <></>}
        empty={
          <EmptyState
            illustration="finance"
            title="Aprimore sua gestão de honorários"
            description="Lance honorários e despesas, acompanhe o que falta faturar e gere faturas para os clientes."
            action={
              perms.readOnly
                ? undefined
                : {
                    label: honoraries ? 'Adicionar honorário' : 'Adicionar despesa',
                    onPress: () =>
                      openForm('/honorarios/novo', {}, { tipo: honoraries ? 'honorario' : 'despesa' }),
                  }
            }
          />
        }
      />
    );

  // A pesquisa chega um instante depois da digitação: parte dos filtros de agora, e não dos de quando a pessoa digitou.
  const change = (patch: Partial<Filters>) => setFilters((current) => ({ ...current, ...patch }));
  const status = filters.status && statusOf(kind, filters.status).label;
  const filtered = !!filters.q || !!status;
  return (
    <>
      <PagedList<Honorary | Expense>
        list={list}
        onRefresh={refresh}
        header={
          <ListHeader>
            {!honoraries && (
              <Segmented
                accessibilityLabel="Despesas ou adiantamentos"
                value={type}
                onChange={(next) => {
                  setType(next);
                  change({ status: null });
                }}
                items={[
                  { value: 'CLIENT_EXPENSE', label: 'Despesas' },
                  { value: 'ADVANCE', label: 'Adiantamentos' },
                ]}
              />
            )}
            <SearchToolbar
              term={filters.q}
              onSearch={(q) => change({ q })}
              searchLabel={config.search}
              filterCount={status ? 1 : 0}
              onFilter={config.statuses.length ? () => setFiltering(true) : undefined}
              applied={
                status
                  ? [
                      {
                        key: 'status',
                        label: `Status: ${status}`,
                        onRemove: () => change({ status: null }),
                      },
                    ]
                  : []
              }
            />
            {!!list.total && (
              <Text tone="muted" style={styles.count}>
                {plural(list.total, ...config.count)}
              </Text>
            )}
          </ListHeader>
        }
        renderItem={(item) =>
          honoraries ? <HonoraryRow item={item as Honorary} /> : <ExpenseRow item={item as Expense} />
        }
        empty={
          <EmptyState
            compact
            title={config.empty}
            description={filtered ? 'Verifique os filtros selecionados.' : undefined}
          />
        }
      />
      <FilterSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        title={config.filters}
        initial={filters}
        cleared={{ ...CLEARED, q: filters.q }}
        onApply={(next) => change({ status: next.status })}
      >
        {(draft, set) => (
          <SelectField
            label="Status"
            value={draft.status}
            onChange={(next) => set({ status: next })}
            clearLabel="Todos os status"
            options={config.statuses.map((value) => ({ value, label: statusOf(kind, value).label }))}
          />
        )}
      </FilterSheet>
    </>
  );
}

const styles = StyleSheet.create({
  // Alinhado com o texto das linhas do bloco.
  count: { paddingHorizontal: space.lg },
});
