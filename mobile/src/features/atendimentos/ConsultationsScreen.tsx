import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { DateRangeField } from '@/components/DateFields';
import { Field, RadioGroup } from '@/components/Field';
import { HeaderIcons } from '@/components/Header';
import { ListHeader, PagedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { FilterSheet, SearchToolbar } from '@/components/Toolbar';
import { useAddMenu } from '@/features/comum/addActions';
import { RecordField } from '@/features/comum/fields';
import { TagsFilterField, useTagNames } from '@/features/etiquetas/Tags';
import { ViewTabs, type ViewChoice } from '@/features/visoes/ViewTabs';
import { api } from '@/lib/api';
import { useCursorList, useRefetchOnFocus } from '@/lib/lists';
import { space } from '@/theme';
import { ConsultationRow } from './ConsultationRow';
import {
  appliedLabels,
  filterCount,
  filtersOfView,
  isFiltering,
  NO_FILTERS,
  queryOf,
  STATUS_OPTIONS,
  WAITING_OPTIONS,
  type ConsultationFilters,
} from './filters';
import type { ConsultationListItem, ConsultationsPage } from './types';
import { useConsultationCommands } from './useConsultationCommands';

const VIEWS: ViewChoice[] = [
  { id: 'all', name: 'Todos os atendimentos', params: {} },
  { id: 'mine', name: 'Meus atendimentos', params: { mine: 'true' } },
];

/** Lista de atendimentos, com as visões e os filtros do web. */
export function ConsultationsScreen() {
  const add = useAddMenu(['CONSULTATION']);
  const commands = useConsultationCommands();
  const tagName = useTagNames();
  const [view, setView] = useState('all');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [choosing, setChoosing] = useState(false);
  const change = (patch: Partial<ConsultationFilters>) => setFilters((current) => ({ ...current, ...patch }));

  const query = queryOf(filters);
  const list = useCursorList<ConsultationListItem, ConsultationsPage>({
    queryKey: ['consultations', 'list', query],
    fetchPage: (cursor, signal) =>
      api.get<ConsultationsPage>('/consultations', { ...query, limit: 30, cursor }, { signal }),
  });
  useRefetchOnFocus(list.query);

  const labels = appliedLabels(filters, tagName);
  const everything = list.first?.grandTotal ?? 0;
  const filtering = isFiltering(filters);
  const isNew = list.first !== undefined && everything === 0 && !filtering;
  const clear = () => {
    setView('all');
    setFilters(NO_FILTERS);
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Atendimentos',
          headerRight: () => (
            <HeaderIcons
              items={[
                {
                  icon: 'plus',
                  label: 'Adicionar atendimento',
                  hidden: !add.available,
                  ...add.button,
                },
              ]}
            />
          ),
        }}
      />
      <PagedList
        list={list}
        header={
          isNew ? undefined : (
            <View>
              <ViewTabs
                module="CONSULTATIONS"
                defaults={VIEWS}
                value={view}
                onOpen={(next) => {
                  setView(next.id);
                  setFilters(filtersOfView(next.params));
                }}
              />
              <ListHeader>
                <SearchToolbar
                  term={filters.q}
                  onSearch={(q) => change({ q })}
                  searchLabel="Pesquisar atendimentos"
                  filterCount={filterCount(labels)}
                  onFilter={() => setChoosing(true)}
                  applied={labels.map(({ key, label, without }) => ({
                    key,
                    label,
                    onRemove: () => change(without),
                  }))}
                />
                {list.first !== undefined && (
                  <View style={styles.summary}>
                    <Text tone="muted" accessibilityLiveRegion="polite">
                      {`${(list.total ?? 0).toLocaleString('pt-BR')} de ${everything.toLocaleString('pt-BR')} atendimentos`}
                    </Text>
                    {filtering && (
                      <Button title="Limpar filtros" variant="neutral" size="sm" onPress={clear} />
                    )}
                  </View>
                )}
              </ListHeader>
            </View>
          )
        }
        renderItem={(item) => <ConsultationRow item={item} commands={commands} />}
        empty={
          isNew ? (
            <EmptyState
              illustration="consultations"
              title="Agilize e organize seus atendimentos"
              description="Registre as conversas com clientes e vincule documentos e atividades."
              action={add.available ? { label: 'Adicionar atendimento', ...add.button } : undefined}
            />
          ) : (
            <EmptyState
              illustration="consultations"
              title="Nenhum atendimento encontrado"
              description="Verifique os filtros selecionados."
            />
          )
        }
      />
      <FilterSheet
        open={choosing}
        onClose={() => setChoosing(false)}
        initial={filters}
        // A pesquisa e a visão ficam fora da folha e não mudam com "Limpar".
        cleared={{ ...NO_FILTERS, q: filters.q, mine: filters.mine }}
        onApply={setFilters}
      >
        {(draft, set) => (
          <>
            <Field label="Situação">
              <RadioGroup
                inline
                value={draft.status}
                options={STATUS_OPTIONS}
                onChange={(status) => set({ status })}
              />
            </Field>
            <Field label="De quem é a vez">
              <RadioGroup
                inline
                value={draft.waitingOn}
                options={WAITING_OPTIONS}
                onChange={(waitingOn) => set({ waitingOn })}
              />
            </Field>
            <DateRangeField
              label="Criados"
              from={draft.from}
              to={draft.to}
              onChange={({ from, to }) => set({ from, to })}
            />
            <RecordField
              type="contact"
              label="Cliente"
              placeholder="Todos os clientes"
              value={draft.client}
              onChange={(client) => set({ client })}
            />
            <TagsFilterField value={draft.tagIds} onChange={(tagIds) => set({ tagIds })} />
          </>
        )}
      </FilterSheet>
    </>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
});
