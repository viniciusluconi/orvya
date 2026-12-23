import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Field, RadioGroup } from '@/components/Field';
import { ListHeader, PagedList } from '@/components/Screen';
import { SelectField } from '@/components/Select';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { FilterSheet, SearchToolbar } from '@/components/Toolbar';
import { openActivityForm } from '@/features/atividades/openActivityForm';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { plural } from '@/lib/format';
import { useCursorList, type CursorPage } from '@/lib/lists';
import { colors, space } from '@/theme';
import { useCourtDocuments } from './CourtDocuments';
import { contextOf, openMovementForm } from './links';
import { MovementRow } from './MovementRow';
import { movementKey, offsetCursor } from './queries';
import { instanceName, isFollowedInCourt } from './rules';
import type { MatterDetail, Movement } from './types';
import { useCourtSync } from './useCourtSync';
import { useMatterCommands } from './useMatterCommands';

interface MovementFilters {
  /** `ROOT`, o processo principal, ou o recurso. */
  instance: string | null;
  source: 'ALL' | 'MANUAL' | 'AUTOMATIC';
}

const CLEARED: MovementFilters = { instance: null, source: 'ALL' };

const SOURCES = [
  { value: 'ALL', label: 'Todos' },
  { value: 'MANUAL', label: 'Manuais' },
  { value: 'AUTOMATIC', label: 'Automáticos' },
] as const;

/** As publicações vinculadas têm seção própria e ficam fora daqui. */
const EVERYTHING = 'NOT_PUBLICATION';

/**
 * Andamentos do processo, do mais novo para o mais antigo. Quando a tela é aberta por um aviso (`?andamento=`), a lista
 * começa nesse andamento, em destaque, com o atalho para os mais novos acima dele.
 */
export function MovementsPanel({ matter }: { matter: MatterDetail }) {
  const perms = usePerms();
  const toast = useToast();
  const client = useQueryClient();
  const commands = useMatterCommands();
  const court = useCourtSync(matter.id);
  // Os parâmetros desta tela, mesmo se outra já estiver por cima quando a pesquisa terminar de esperar a digitação.
  const navigation = useNavigation<{ setParams: (params: { andamento?: string }) => void }>();
  const { andamento } = useLocalSearchParams<{ andamento?: string }>();
  const [filters, setFilters] = useState(CLEARED);
  const [term, setTerm] = useState('');
  const [filtering, setFiltering] = useState(false);

  // Um aviso tocado com a lista já rolada recomeça do topo, onde está o andamento dele.
  const [arrived, setArrived] = useState(andamento);
  if (andamento && andamento !== arrived) setArrived(andamento);

  const showAll = () => navigation.setParams({ andamento: undefined });
  const located = useQuery({
    queryKey: ['matters', matter.id, 'movements', 'position', andamento],
    queryFn: ({ signal }) =>
      api.get<{ position: number }>(
        `/matters/${matter.id}/movements/${andamento}/position`,
        { source: EVERYTHING },
        { signal },
      ),
    enabled: !!andamento,
  });
  const missing = andamento ? located.error : null;
  useEffect(() => {
    if (!missing) return;
    toast.error(missing);
    navigation.setParams({ andamento: undefined });
  }, [missing, navigation, toast]);

  const start = andamento ? located.data?.position : 0;
  const list = useCursorList<Movement>({
    queryKey: ['matters', matter.id, 'movements', filters, term, start],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<Movement>>(
        `/matters/${matter.id}/movements`,
        {
          source: filters.source === 'ALL' ? EVERYTHING : filters.source,
          instanceId: filters.instance,
          q: term,
          limit: 30,
          cursor: cursor ?? (start ? offsetCursor(start) : undefined),
        },
        { signal },
      ),
    enabled: start !== undefined,
  });
  const documentsOf = useCourtDocuments(matter.id, list.query.data?.pages.map((page) => page.items) ?? []);

  const names = new Map(matter.instances.map((instance) => [instance.id, instanceName(instance)]));
  const instances = [
    { value: 'ROOT', label: 'Processo principal' },
    ...matter.instances.map((instance) => ({ value: instance.id, label: instanceName(instance) })),
  ];
  // A posição do andamento aberto vale para a lista inteira: filtrar volta a ela.
  const apply = (next: MovementFilters) => {
    setFilters(next);
    showAll();
  };
  const search = (next: string) => {
    setTerm(next);
    showAll();
  };
  const applied = [
    ...(filters.instance
      ? [
          {
            key: 'instance',
            label: instances.find((option) => option.value === filters.instance)?.label ?? 'Instância',
            onRemove: () => apply({ ...filters, instance: null }),
          },
        ]
      : []),
    ...(filters.source === 'ALL'
      ? []
      : [
          {
            key: 'source',
            label: SOURCES.find((option) => option.value === filters.source)!.label,
            onRemove: () => apply({ ...filters, source: 'ALL' }),
          },
        ]),
  ];
  const narrowed = applied.length > 0 || !!term;
  const total = list.total ?? 0;
  const canLink =
    matter.permissions.canEdit &&
    !perms.readOnly &&
    perms.feature('lawsuitSearch') &&
    matter.status === 'ACTIVE' &&
    !!matter.cnjNumber;
  const canSync = canLink && isFollowedInCourt(matter);

  const edit = (movement: Movement) => {
    client.setQueryData(movementKey(matter.id, movement.id), movement);
    openMovementForm(matter.id, movement.id);
  };
  const remove = async (movement: Movement) => {
    const accepted = await confirm({
      title: 'Excluir andamento?',
      message: 'Esta ação não poderá ser desfeita.',
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (accepted)
      await commands.run('Excluindo andamento…', 'O andamento foi excluído.', () =>
        api.del(`/matters/${matter.id}/movements/${movement.id}`),
      );
  };

  return (
    <>
      <PagedList
        key={arrived ?? 'todos'}
        list={list}
        header={
          <ListHeader>
            {(narrowed || total > 0) && (
              <SearchToolbar
                term={term}
                onSearch={search}
                placeholder="Pesquisar andamentos"
                filterCount={applied.length}
                onFilter={() => setFiltering(true)}
                applied={applied}
              />
            )}
            {(total > 0 || canSync) && (
              <View style={styles.count}>
                <Text tone="muted" style={styles.fill}>
                  {court.waiting ? 'Atualizando com o tribunal…' : plural(total, 'andamento', 'andamentos')}
                </Text>
                {canSync && (
                  <IconButton
                    icon="sync-alt"
                    label="Atualizar com o tribunal"
                    color={colors.primary}
                    size={36}
                    iconSize={18}
                    loading={court.sending}
                    onPress={() => void court.sync()}
                  />
                )}
              </View>
            )}
            {!!start && (
              <Button
                title={
                  start === 1
                    ? 'Ver 1 andamento mais recente'
                    : `Ver ${start.toLocaleString('pt-BR')} andamentos mais recentes`
                }
                icon="arrow-up"
                variant="neutral"
                size="sm"
                style={styles.newer}
                onPress={showAll}
              />
            )}
          </ListHeader>
        }
        renderItem={(movement) => (
          <MovementRow
            movement={movement}
            matterTitle={matter.title}
            instance={movement.instanceId ? names.get(movement.instanceId) : undefined}
            term={term}
            highlighted={movement.id === andamento}
            documents={documentsOf(movement)}
            onCreate={(type) => openActivityForm({ type, movementId: movement.id }, contextOf(matter))}
            onEdit={() => edit(movement)}
            onDelete={() => void remove(movement)}
          />
        )}
        empty={
          <EmptyState
            illustration="history"
            title="Nenhum andamento encontrado"
            description={
              narrowed
                ? 'Verifique os filtros selecionados.'
                : isFollowedInCourt(matter)
                  ? 'Os andamentos do tribunal aparecem aqui após a primeira atualização.'
                  : perms.readOnly
                    ? undefined
                    : canLink
                      ? 'Adicione andamentos manuais ou vincule o processo ao tribunal.'
                      : 'Adicione andamentos manuais.'
            }
            action={
              narrowed || perms.readOnly
                ? undefined
                : { label: 'Adicionar andamento', onPress: () => openMovementForm(matter.id) }
            }
          />
        }
      />
      <FilterSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        initial={filters}
        cleared={CLEARED}
        onApply={apply}
      >
        {(draft, change) => (
          <>
            <Field label="Fonte">
              <RadioGroup
                inline
                value={draft.source}
                options={[...SOURCES]}
                onChange={(source) => change({ source })}
              />
            </Field>
            {matter.instances.length > 0 && (
              <SelectField
                label="Instância"
                value={draft.instance}
                clearLabel="Todas as instâncias"
                options={instances}
                onChange={(instance) => change({ instance })}
              />
            )}
          </>
        )}
      </FilterSheet>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  count: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 24 },
  newer: { alignSelf: 'flex-start' },
});
