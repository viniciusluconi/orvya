import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, ButtonRow, IconButton } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { ListHeader, PagedList, TabHeader } from '@/components/Screen';
import { OptionSheet } from '@/components/Select';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { SearchToolbar } from '@/components/Toolbar';
import { useAddMenu } from '@/features/comum/addActions';
import { useMembers, useTeams } from '@/features/comum/lookups';
import { TagsSheet, useTagNames } from '@/features/etiquetas/Tags';
import { ViewTabs, type ViewChoice } from '@/features/visoes/ViewTabs';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { ApiError } from '@/lib/errors';
import { useCursorList, useRefetchOnFocus } from '@/lib/lists';
import { colors, space } from '@/theme';
import {
  filterLabels,
  NO_FILTERS,
  parseFilters,
  parseView,
  SORTS,
  STATUS_LABEL,
  type MatterFilters,
  type MatterSort,
} from './filters';
import { MatterFilterSheet } from './MatterFilterSheet';
import { MatterRow } from './MatterRow';
import { ReadOnlyMatters } from './ReadOnlyMatters';
import type { MatterListItem, MattersPage } from './types';
import { useContactName } from './useContactName';
import { useMatterCommands } from './useMatterCommands';

const STATUSES = (Object.keys(STATUS_LABEL) as MatterFilters['status'][]).map((value) => ({
  value,
  label: STATUS_LABEL[value],
}));

/** O servidor trata a lista com filtros como gravação e a recusa em escritório só para consulta. */
const isReadOnlyRefusal = (error: unknown) =>
  error instanceof ApiError && ['TENANT_READ_ONLY', 'IMPERSONATION_READ_ONLY'].includes(error.code);

/** Aba Processos. */
export function MattersScreen() {
  const add = useAddMenu(['MATTER']);
  return (
    <View style={styles.screen}>
      <TabHeader
        title="Processos"
        actions={
          add.available && (
            <IconButton icon="plus" label="Adicionar processo" color={colors.text} onPress={add.open} />
          )
        }
      />
      <MatterList onAdd={add.available ? add.open : undefined} />
    </View>
  );
}

function MatterList({ onAdd }: { onAdd?: () => void }) {
  const me = useMe();
  const navigation = useNavigation<{ setParams: (params: { filtros?: string }) => void }>();
  const { filtros } = useLocalSearchParams<{ filtros?: string }>();
  const [linked, setLinked] = useState(filtros);
  const [view, setView] = useState('all');
  const [filters, setFilters] = useState(() => parseFilters(filtros));
  const [sort, setSort] = useState<MatterSort>(SORTS[0].value);
  const [sheet, setSheet] = useState<'filters' | 'status' | 'sort' | 'tags' | null>(null);
  const [tagged, setTagged] = useState<{ id: string; tags: string[] } | null>(null);

  // Filtros de um atalho do Início: valem na chegada e saem do endereço, para o mesmo atalho valer outra vez depois.
  if (filtros !== linked) {
    setLinked(filtros);
    if (filtros) {
      setView('all');
      setFilters(parseFilters(filtros));
    }
  }
  useEffect(() => {
    if (filtros) navigation.setParams({ filtros: undefined });
  }, [filtros, navigation]);

  const list = useCursorList<MatterListItem, MattersPage>({
    queryKey: ['matters', 'list', filters, sort],
    fetchPage: (cursor, signal) =>
      api.post<MattersPage>('/matters/search', { ...filters, sort, limit: 30, cursor }, { signal }),
  });
  useRefetchOnFocus(list.query);

  const commands = useMatterCommands();
  const members = useMembers();
  // O próprio nome já é conhecido: "Meus processos" não espera a lista de pessoas.
  const person = (id: string) => (id === me.user.id ? me.user.name : members.nameOf(id));
  const team = useTeams().nameOf;
  const contact = useContactName(filters.clientIds[0] ?? null).nameOf;
  const tag = useTagNames();
  const change = (patch: Partial<MatterFilters>) => setFilters((current) => ({ ...current, ...patch }));

  if (isReadOnlyRefusal(list.query.error)) return <ReadOnlyMatters />;

  const labels = filterLabels(filters, { person, contact, team, tag });
  const filtering = labels.length > 0 || !!filters.q || filters.status !== 'ACTIVE';
  const total = list.total ?? 0;
  const everything = list.first?.grandTotal ?? 0;
  const views: ViewChoice[] = [
    { id: 'all', name: 'Todos os processos', icon: 'folder', params: {} },
    {
      id: 'mine',
      name: 'Meus processos',
      icon: 'user-check',
      params: { filters: JSON.stringify({ ...NO_FILTERS, responsibleIds: [me.user.id] }) },
    },
    {
      id: 'unassigned',
      name: 'Sem responsável',
      icon: 'user-slash',
      params: { filters: JSON.stringify({ ...NO_FILTERS, unassigned: true }) },
    },
  ];
  const openView = (next: ViewChoice) => {
    const opened = parseView(next.params);
    setView(next.id);
    setFilters(opened.filters);
    setSort(opened.sort);
  };
  const isNew = list.first !== undefined && everything === 0 && !filtering;

  return (
    <>
      <PagedList
        testID="processos"
        list={list}
        header={
          isNew ? undefined : (
            <View>
              <ViewTabs module="MATTERS" defaults={views} value={view} onOpen={openView} />
              <ListHeader>
                <SearchToolbar
                  term={filters.q ?? ''}
                  onSearch={(term) => change({ q: term || null })}
                  placeholder="Pesquisar processos"
                  filterCount={labels.length}
                  onFilter={() => setSheet('filters')}
                  applied={labels.map(({ key, label, without }) => ({
                    key,
                    label,
                    onRemove: () => change(without),
                  }))}
                />
                <ButtonRow>
                  <Button
                    title={STATUS_LABEL[filters.status]}
                    accessibilityLabel={`Situação dos processos: ${STATUS_LABEL[filters.status]}`}
                    variant="neutral"
                    size="sm"
                    menu
                    onPress={() => setSheet('status')}
                  />
                  <Button
                    title={SORTS.find((option) => option.value === sort)!.label}
                    accessibilityLabel={`Ordenar por: ${SORTS.find((option) => option.value === sort)!.label}`}
                    variant="neutral"
                    size="sm"
                    menu
                    onPress={() => setSheet('sort')}
                  />
                </ButtonRow>
                {filtering && list.first !== undefined && (
                  <View style={styles.count}>
                    <Icon name="list-ul" size={16} color={colors.muted} />
                    <Text tone="muted">
                      {`${total.toLocaleString('pt-BR')} de ${everything.toLocaleString('pt-BR')} processos`}
                    </Text>
                  </View>
                )}
              </ListHeader>
            </View>
          )
        }
        renderItem={(matter) => (
          <MatterRow
            matter={matter}
            commands={commands}
            onTag={() => {
              setTagged({ id: matter.id, tags: matter.tags.map((item) => item.id) });
              setSheet('tags');
            }}
          />
        )}
        empty={
          isNew ? (
            <EmptyState
              illustration="matters"
              title="Gerencie e organize seus processos no Orvya"
              description="Busque nos tribunais ou adicione manualmente."
              action={onAdd && { label: 'Adicionar processo', onPress: onAdd }}
            />
          ) : (
            <EmptyState
              illustration="matters"
              title="Nenhum processo encontrado"
              description={filtering ? 'Verifique os filtros selecionados.' : undefined}
            />
          )
        }
      />
      <MatterFilterSheet
        open={sheet === 'filters'}
        onClose={() => setSheet(null)}
        filters={filters}
        onApply={setFilters}
      />
      <OptionSheet
        open={sheet === 'status'}
        onClose={() => setSheet(null)}
        title="Situação dos processos"
        options={STATUSES}
        value={filters.status}
        onSelect={(status) => status && change({ status })}
      />
      <OptionSheet
        open={sheet === 'sort'}
        onClose={() => setSheet(null)}
        title="Ordenar por"
        options={[...SORTS]}
        value={sort}
        onSelect={(next) => next && setSort(next)}
      />
      {tagged && (
        <TagsSheet
          open={sheet === 'tags'}
          onClose={() => setSheet(null)}
          entity="MATTER"
          id={tagged.id}
          value={tagged.tags}
          onChanged={(tags) => setTagged({ id: tagged.id, tags })}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  count: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
