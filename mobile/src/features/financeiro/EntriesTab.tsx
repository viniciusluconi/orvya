import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useToday } from '@/components/Calendar';
import type { MenuContent } from '@/components/Menu';
import { GroupedList, GroupTitle, ListHeader, type ListSection } from '@/components/Screen';
import { SelectField } from '@/components/Select';
import { EmptyState } from '@/components/States';
import { FilterSheet, SearchToolbar } from '@/components/Toolbar';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useCursorList, useRefetchOnFocus, type CursorPage } from '@/lib/lists';
import { categoryFilterOptions, useAccounts, useCategories, useCostCenters } from './accounts';
import { dayOf, monthRange, type Entry } from './entries';
import { EntryRow } from './EntryRow';
import { DIRECTION_OPTIONS, NO_FILTERS, STATUS_OPTIONS, type EntryFilters } from './filters';
import { MonthNav } from './MonthNav';
import { useEntryActions } from './useEntryActions';

/** Lançamentos com vencimento no mês: pesquisa, filtros e as linhas por dia. */
export function EntriesTab({
  month,
  onMonth,
  filters,
  onFilters,
  add,
}: {
  month: string;
  onMonth: (month: string) => void;
  filters: EntryFilters;
  onFilters: (filters: EntryFilters) => void;
  /** O "Adicionar lançamento"; sem ele, a pessoa só consulta. */
  add?: { label: string; menu: MenuContent };
}) {
  const today = useToday();
  const [filtering, setFiltering] = useState(false);
  const actions = useEntryActions();
  const accounts = useAccounts();
  const categories = useCategories();
  const centers = useCostCenters();

  const list = useCursorList<Entry>({
    queryKey: ['financial', 'entries', month, filters],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<Entry>>(
        '/financial/entries',
        { ...monthRange(month), ...filters, limit: 30, cursor },
        { signal },
      ),
    // Os lançamentos de outro mês não podem aparecer sob o nome do novo, nem por um instante.
    keepPrevious: false,
  });
  useRefetchOnFocus(list.query);
  // Sem nada no filtro, falta saber se o escritório ainda não começou a usar o financeiro.
  const any = useQuery({
    queryKey: ['financial', 'entries', 'any'],
    queryFn: ({ signal }) => api.get<CursorPage<Entry>>('/financial/entries', { limit: 1 }, { signal }),
    enabled: list.total === 0,
  });

  const groups = [
    {
      key: 'accountId',
      title: 'Conta',
      all: 'Todas as contas',
      options: (accounts.data ?? []).map(({ id, name }) => ({ value: id, label: name })),
    },
    {
      key: 'categoryId',
      title: 'Categoria',
      all: 'Todas as categorias',
      options: categoryFilterOptions(categories.data),
    },
    {
      key: 'costCenterId',
      title: 'Centro de custo',
      all: 'Todos os centros de custo',
      options: (centers.data ?? []).map(({ id, name }) => ({ value: id, label: name })),
    },
    { key: 'direction', title: 'Tipo', all: 'Entradas e saídas', options: DIRECTION_OPTIONS },
    { key: 'status', title: 'Situação', all: 'Todas as situações', options: STATUS_OPTIONS },
  ] as const;
  const applied = groups.flatMap(({ key, title, options }) => {
    const value = filters[key];
    if (!value) return [];
    const label = options.find((option) => option.value === value)?.label ?? '…';
    return [{ key, label: `${title}: ${label}`, onRemove: () => onFilters({ ...filters, [key]: null }) }];
  });

  const filtered = applied.length > 0 || !!filters.q;
  const unused = list.total === 0 && any.data?.total === 0;
  return (
    <View style={styles.screen}>
      {!unused && <MonthNav month={month} onChange={onMonth} />}
      <GroupedList
        // Cada mês começa do alto da lista.
        key={month}
        testID="lancamentos"
        sections={byDay(list.items, today)}
        more={list}
        loading={list.query.isPending || (list.total === 0 && any.isPending)}
        error={list.query.data ? null : list.query.error}
        // As contas dão o nome nas linhas e as opções do filtro: se falharam, puxar também as recupera.
        onRefresh={() => Promise.all([list.query.refetch(), accounts.refetch()])}
        header={
          unused ? undefined : (
            <ListHeader>
              <SearchToolbar
                term={filters.q}
                onSearch={(q) => onFilters({ ...filters, q })}
                searchLabel="Pesquisar lançamentos"
                filterCount={applied.length}
                onFilter={() => setFiltering(true)}
                applied={applied}
              />
            </ListHeader>
          )
        }
        renderHeader={(section) => <GroupTitle title={section.title} />}
        renderItem={(entry) => (
          <EntryRow
            entry={entry}
            actions={actions}
            showAccount={(accounts.data?.length ?? 0) > 1 && !filters.accountId}
          />
        )}
        empty={
          unused ? (
            <EmptyState
              illustration="finance"
              title="Organize o financeiro do escritório"
              description="Registre entradas, saídas e transferências e acompanhe o que foi recebido e pago."
              action={add}
            />
          ) : (
            <EmptyState
              title="Nenhum lançamento encontrado"
              description={
                filtered
                  ? 'Verifique os filtros selecionados.'
                  : 'Não há lançamentos com vencimento neste mês.'
              }
            />
          )
        }
      />
      <FilterSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        title="Filtros dos lançamentos"
        initial={filters}
        // A pesquisa tem o próprio campo: "Limpar" não mexe nela.
        cleared={{ ...NO_FILTERS, q: filters.q }}
        onApply={onFilters}
      >
        {(draft, change) =>
          groups.map(({ key, title, all, options }) => (
            <SelectField<string>
              key={key}
              label={title}
              clearLabel={all}
              value={draft[key]}
              options={[...options]}
              onChange={(value) => change({ [key]: value })}
            />
          ))
        }
      </FilterSheet>
      {actions.sheet}
    </View>
  );
}

/** Grupos por dia de vencimento, na ordem em que o servidor devolve. */
function byDay(entries: Entry[], today: string): ListSection<Entry>[] {
  const sections: ListSection<Entry>[] = [];
  for (const entry of entries) {
    const day = dayOf(entry.dueDate);
    const last = sections.at(-1);
    if (last?.key === day) last.data.push(entry);
    else sections.push({ key: day, title: day === today ? `Hoje, ${date(day)}` : date(day), data: [entry] });
  }
  return sections;
}

const styles = StyleSheet.create({
  // À frente das abas: a sombra e o esmaecido delas cairiam sobre os botões do mês.
  screen: { flex: 1, zIndex: 2 },
});
