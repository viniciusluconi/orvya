import { useQueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { SkeletonRows } from '@/components/Loading';
import { SwitchRow } from '@/components/Row';
import { ListHeader, PagedList, ScrollScreen } from '@/components/Screen';
import { OptionSheet, type LookupItem } from '@/components/Select';
import { Banner, EmptyState, ErrorState } from '@/components/States';
import { Tabs } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { FilterSheet, SearchToolbar, type AppliedFilter } from '@/components/Toolbar';
import { RecordField } from '@/features/comum/fields';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { usePerms } from '@/lib/auth';
import { plural, relative } from '@/lib/format';
import { colors, space } from '@/theme';
import { AccountNotice, isActivated, NotActivated, SignaturesUnavailable } from './AccountNotice';
import { EnvelopeRow } from './EnvelopeRow';
import { SITUATIONS } from './labels';
import { useEnvelopeList, useSignatureConnection, useSituationCounts } from './queries';
import { signatures } from './service';
import type { SignatureConnection, Situation } from './types';
import { useEnvelopeActions } from './useEnvelopeActions';

/** "Assinatura digital": os documentos enviados para assinatura, por situação. */
export function EnvelopesScreen() {
  const enabled = usePerms().feature('odsign');
  const connection = useSignatureConnection();
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Assinatura digital' }} />
      {!enabled ? (
        <SignaturesUnavailable />
      ) : connection.data && isActivated(connection.data) ? (
        <EnvelopeList connection={connection.data} />
      ) : connection.data || connection.error ? (
        <ScrollScreen onRefresh={() => connection.refetch()}>
          {connection.data ? (
            <NotActivated connection={connection.data} />
          ) : (
            <ErrorState error={connection.error} onRetry={() => void connection.refetch()} />
          )}
        </ScrollScreen>
      ) : (
        <SkeletonRows />
      )}
    </View>
  );
}

type Sort = 'updated:desc' | 'updated:asc' | 'subject:asc' | 'subject:desc';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'updated:desc', label: 'Última alteração: mais recentes' },
  { value: 'updated:asc', label: 'Última alteração: mais antigas' },
  { value: 'subject:asc', label: 'Nome: de A a Z' },
  { value: 'subject:desc', label: 'Nome: de Z a A' },
];

interface Filters {
  mine: boolean;
  matter: LookupItem | null;
}
const CLEARED: Filters = { mine: false, matter: null };

function EnvelopeList({ connection }: { connection: SignatureConnection }) {
  const toast = useToast();
  const client = useQueryClient();
  const params = useLocalSearchParams<{ situacao?: string }>();
  const situation = SITUATIONS.find((option) => option.value === params.situacao)?.value;
  const [term, setTerm] = useState('');
  const [sort, setSort] = useState<Sort>('updated:desc');
  const [filters, setFilters] = useState(CLEARED);
  const [filtering, setFiltering] = useState(false);
  const [sorting, setSorting] = useState(false);
  const counts = useSituationCounts();
  const actions = useEnvelopeActions({ connected: connection.connected });
  const [by, dir] = sort.split(':');
  const list = useEnvelopeList({
    folder: situation ?? 'all',
    q: term,
    sender: filters.mine ? 'mine' : 'all',
    matterId: filters.matter?.id,
    sort: by,
    dir,
  });
  useRefetchOnFocus(list.query);

  // Logo depois da ativação, os envelopes chegam aos poucos: a lista se atualiza sozinha até a primeira conferência acabar.
  const importing = connection.connected && !connection.lastSyncAt;
  useEffect(() => {
    if (!importing) return;
    const timer = setInterval(() => void client.invalidateQueries({ queryKey: ['odsign'] }), 5_000);
    return () => clearInterval(timer);
  }, [importing, client]);

  /** Puxar a lista também confere os envelopes no serviço de assinaturas. */
  const refresh = async () => {
    if (connection.connected) await signatures.post('/sync').catch((error: unknown) => toast.error(error));
    await client.invalidateQueries({ queryKey: ['odsign'] });
  };

  const open = (next: Situation | 'all') => router.setParams({ situacao: next === 'all' ? '' : next });
  const applied: AppliedFilter[] = [];
  if (filters.mine)
    applied.push({
      key: 'mine',
      label: 'Enviados por mim',
      onRemove: () => setFilters({ ...filters, mine: false }),
    });
  if (filters.matter)
    applied.push({
      key: 'matter',
      label: `Processo: ${filters.matter.label}`,
      onRemove: () => setFilters({ ...filters, matter: null }),
    });
  const narrowed = !!term || applied.length > 0;
  const clear = () => {
    setTerm('');
    setFilters(CLEARED);
    open('all');
  };

  return (
    <>
      <Tabs<Situation | 'all'>
        items={[
          { value: 'all', label: 'Todas', count: counts.data?.all },
          ...SITUATIONS.map((option) => ({ ...option, count: counts.data?.[option.value] })),
        ]}
        value={situation ?? 'all'}
        onChange={open}
      />
      <PagedList
        testID="envelopes"
        list={list}
        onRefresh={refresh}
        header={
          <ListHeader>
            <AccountNotice connection={connection} />
            {importing && <Banner title="Importando os envelopes">A lista se atualiza sozinha.</Banner>}
            <SearchToolbar
              term={term}
              onSearch={setTerm}
              placeholder="Pesquisar envelopes"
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
              {/* Sem pesquisa nem filtro, a quantidade já está na aba. */}
              {narrowed && !!list.total && (
                <Text tone="muted" numberOfLines={1}>
                  {plural(list.total, 'envelope', 'envelopes')}
                </Text>
              )}
            </View>
            {!!connection.lastSyncAt && (
              <Text variant="small" tone="muted">
                {`Atualizado ${relative(connection.lastSyncAt)}`}
              </Text>
            )}
          </ListHeader>
        }
        renderItem={(envelope) => <EnvelopeRow envelope={envelope} actions={actions} />}
        empty={
          narrowed || (situation && situation !== 'deleted') ? (
            <EmptyState
              illustration="filter"
              title="Nenhum envelope encontrado"
              description="Verifique os filtros selecionados."
              action={{ label: 'Limpar filtros', onPress: clear }}
            />
          ) : situation ? (
            <EmptyState
              illustration="documents"
              title="Nenhum envelope excluído"
              action={{ label: 'Ver todos os envelopes', onPress: clear }}
            />
          ) : (
            <EmptyState
              illustration="documents"
              title="Nenhum envelope ainda"
              description="Os documentos enviados para assinatura pelo computador aparecem aqui."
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
        onSelect={(next) => setSort(next ?? 'updated:desc')}
      />
      <FilterSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        title="Filtros dos envelopes"
        initial={filters}
        cleared={CLEARED}
        onApply={setFilters}
      >
        {(draft, change) => (
          <>
            <RecordField
              label="Processo"
              type="matter"
              value={draft.matter}
              onChange={(matter) => change({ matter })}
              placeholder="Todos os processos"
            />
            <View style={styles.switch}>
              <SwitchRow
                label="Enviados por mim"
                description="Só os envelopes que você enviou pelo Orvya"
                value={draft.mine}
                onChange={(mine) => change({ mine })}
                last
              />
            </View>
          </>
        )}
      </FilterSheet>
      {actions.dialogs}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  switch: { marginHorizontal: -space.lg },
});
