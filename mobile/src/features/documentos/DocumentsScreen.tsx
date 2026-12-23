import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { DOCUMENT_KIND_LABEL, DOCUMENT_KINDS, type DocumentKind } from '@orvya/shared';
import { Button } from '@/components/Button';
import { DateRangeField } from '@/components/DateFields';
import { HeaderIcons } from '@/components/Header';
import { ListHeader, PagedList } from '@/components/Screen';
import { OptionSheet, SelectField, type LookupItem } from '@/components/Select';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { FilterSheet, SearchToolbar, type AppliedFilter } from '@/components/Toolbar';
import { openForm, useRecordContext, type RecordContext } from '@/features/comum/context';
import { RecordField } from '@/features/comum/fields';
import { useMembers } from '@/features/comum/lookups';
import { usePerms } from '@/lib/auth';
import { plural } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { space } from '@/theme';
import { DocumentRow } from './DocumentRow';
import { useDocumentList } from './queries';
import { linkIds, periodText, type RecordLink } from './rules';
import { useDocumentActions } from './useDocumentActions';

type Sort = 'UPDATED_DESC' | 'UPDATED_ASC';

interface Filters {
  period: 'created' | 'updated';
  from: string | null;
  to: string | null;
  responsibleId: string | null;
  contact: LookupItem | null;
  link: RecordLink | null;
  kind: DocumentKind | null;
}

const CLEARED: Filters = {
  period: 'updated',
  from: null,
  to: null,
  responsibleId: null,
  contact: null,
  link: null,
  kind: null,
};

const SORTS: { value: Sort; label: string }[] = [
  { value: 'UPDATED_DESC', label: 'Última edição: mais recentes' },
  { value: 'UPDATED_ASC', label: 'Última edição: mais antigos' },
];
const PERIODS: { value: Filters['period']; label: string }[] = [
  { value: 'created', label: 'Criados entre' },
  { value: 'updated', label: 'Atualizados entre' },
];
const KINDS = DOCUMENT_KINDS.map((kind) => ({ value: kind, label: DOCUMENT_KIND_LABEL[kind] }));

/** Aberta a partir de um registro, a lista já vem filtrada por ele. */
function filtersOf({ matter, consultation, contact }: RecordContext): Filters {
  const link = matter
    ? { id: matter.id, label: matter.label || 'Processo selecionado', kind: 'MATTER' }
    : consultation && {
        id: consultation.id,
        label: consultation.label || 'Atendimento selecionado',
        kind: 'CONSULTATION',
      };
  return {
    ...CLEARED,
    link: link ?? null,
    contact: contact ? { id: contact.id, label: contact.label || 'Pessoa selecionada' } : null,
  };
}

/** Documentos do escritório: pesquisa, filtros e as ações de cada um. */
export function DocumentsScreen() {
  const perms = usePerms();
  const { all: members, nameOf } = useMembers();
  const actions = useDocumentActions();
  const context = useRecordContext();
  const [term, setTerm] = useState('');
  const [sort, setSort] = useState<Sort>('UPDATED_DESC');
  const [filters, setFilters] = useState(() => filtersOf(context));
  const [filtering, setFiltering] = useState(false);
  const [sorting, setSorting] = useState(false);
  const change = (patch: Partial<Filters>) => setFilters((current) => ({ ...current, ...patch }));

  const list = useDocumentList({
    q: term,
    sort,
    kind: filters.kind,
    responsibleId: filters.responsibleId,
    contactId: filters.contact?.id,
    ...linkIds(filters.link),
    [`${filters.period}From`]: filters.from,
    [`${filters.period}To`]: filters.to,
  });
  useRefetchOnFocus(list.query);

  const applied: AppliedFilter[] = [];
  if (filters.responsibleId)
    applied.push({
      key: 'responsible',
      label: `Responsável: ${nameOf(filters.responsibleId)}`,
      onRemove: () => change({ responsibleId: null }),
    });
  if (filters.kind)
    applied.push({
      key: 'kind',
      label: `Tipo: ${DOCUMENT_KIND_LABEL[filters.kind]}`,
      onRemove: () => change({ kind: null }),
    });
  if (filters.from || filters.to)
    applied.push({
      key: 'period',
      label: `${filters.period === 'created' ? 'Criados' : 'Atualizados'} ${periodText(filters.from, filters.to)}`,
      onRemove: () => change({ from: null, to: null }),
    });
  if (filters.contact)
    applied.push({
      key: 'contact',
      label: `Cliente: ${filters.contact.label}`,
      onRemove: () => change({ contact: null }),
    });
  if (filters.link)
    applied.push({
      key: 'link',
      label: `${filters.link.kind === 'CONSULTATION' ? 'Atendimento' : 'Processo'}: ${filters.link.label}`,
      onRemove: () => change({ link: null }),
    });

  const filtered = !!term || applied.length > 0;
  const blank = !filtered && list.total === 0;
  const add = () => openForm('/documentos/novo');
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Documentos',
          headerRight: () => (
            <HeaderIcons
              items={[{ icon: 'plus', label: 'Novo documento', hidden: perms.readOnly, onPress: add }]}
            />
          ),
        }}
      />
      <PagedList
        testID="documentos"
        list={list}
        header={
          blank ? undefined : (
            <ListHeader>
              <SearchToolbar
                term={term}
                onSearch={setTerm}
                placeholder="Buscar documentos"
                filterCount={applied.length}
                onFilter={() => setFiltering(true)}
                applied={applied}
              />
              <View style={styles.summary}>
                <Button
                  title={SORTS.find((option) => option.value === sort)?.label ?? ''}
                  variant="neutral"
                  size="sm"
                  menu
                  accessibilityHint="Muda a ordem da lista"
                  onPress={() => setSorting(true)}
                />
                {filtered && !!list.total && (
                  <Text tone="muted">{plural(list.total, 'documento', 'documentos')}</Text>
                )}
              </View>
            </ListHeader>
          )
        }
        renderItem={(document) => <DocumentRow document={document} actions={actions} />}
        empty={
          filtered ? (
            <EmptyState
              illustration="filter"
              title="Nenhum documento encontrado"
              description="Verifique os filtros selecionados."
              action={{
                label: 'Limpar filtros',
                onPress: () => {
                  setTerm('');
                  setFilters(CLEARED);
                },
              }}
            />
          ) : (
            <EmptyState
              illustration="documents"
              title="Crie, padronize e gerencie seus documentos"
              description="Envie arquivos e gere documentos a partir de modelos."
              action={perms.readOnly ? undefined : { label: 'Novo documento', onPress: add }}
            />
          )
        }
      />
      <OptionSheet
        open={sorting}
        onClose={() => setSorting(false)}
        title="Ordenar por"
        options={SORTS}
        value={sort}
        onSelect={(next) => setSort(next ?? 'UPDATED_DESC')}
      />
      <FilterSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        title="Filtros dos documentos"
        initial={filters}
        cleared={CLEARED}
        onApply={setFilters}
      >
        {(draft, set) => (
          <>
            <SelectField
              label="Período"
              value={draft.period}
              onChange={(period) => set({ period: period ?? 'updated' })}
              options={PERIODS}
            />
            <DateRangeField label="Datas" from={draft.from} to={draft.to} onChange={set} />
            <SelectField
              label="Responsável"
              value={draft.responsibleId}
              onChange={(responsibleId) => set({ responsibleId })}
              // Também quem já saiu do escritório: os documentos dessa pessoa continuam aqui.
              options={members.map(({ userId, name }) => ({ value: userId, label: name }))}
              clearLabel="Todos os responsáveis"
            />
            <RecordField
              label="Cliente"
              type="contact"
              value={draft.contact}
              onChange={(contact) => set({ contact })}
              placeholder="Todos os clientes"
            />
            <RecordField
              label="Processo ou atendimento"
              type="matter-or-consultation"
              value={draft.link}
              onChange={(link) => set({ link })}
              placeholder="Todos"
            />
            <SelectField
              label="Tipo"
              value={draft.kind}
              onChange={(kind) => set({ kind })}
              options={KINDS}
              clearLabel="Todos os tipos"
            />
          </>
        )}
      </FilterSheet>
    </>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
});
