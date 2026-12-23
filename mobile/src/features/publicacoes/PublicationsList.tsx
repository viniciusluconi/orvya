import { router, useIsFocused } from 'expo-router';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, IconButton } from '@/components/Button';
import { Field, RadioGroup } from '@/components/Field';
import { SkeletonCards } from '@/components/Loading';
import { ListHeader, PagedList } from '@/components/Screen';
import { OptionSheet } from '@/components/Select';
import { Banner, EmptyState } from '@/components/States';
import { useHiddenTabBar } from '@/components/TabBar';
import { useToast } from '@/components/Toast';
import { FilterSheet, SearchToolbar } from '@/components/Toolbar';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { showMenu } from '@/lib/dialogs';
import { errorMessage } from '@/lib/errors';
import { useCursorList } from '@/lib/lists';
import { colors, hairline, size, space } from '@/theme';
import { PublicationCard } from './PublicationCard';
import { LISTS, useListAnalyses, useSearches } from './queries';
import {
  assignHref,
  pendingInMany,
  pendingWarning,
  PERIODS,
  publicationHref,
  publicationsCount,
  STATUSES,
  type ListContext,
} from './rules';
import type { Publication, PublicationCounts, PublicationsPage } from './types';
import { confirmTreatment, useTreatment, type Treatment } from './useTreatment';

const ANY_TIME: Pick<ListContext, 'period'> = { period: 'all' };

const fetchPage = (filters: ListContext, limit: number, cursor?: string, signal?: AbortSignal) =>
  api.get<PublicationsPage>('/publications', { ...filters, limit, cursor }, { signal });

/** Publicações de uma aba e situação, com a pesquisa, o período, o tratamento e a seleção de várias. */
export function PublicationsList({
  filters,
  onFilters,
  counts,
  onRefresh,
  selected,
  onSelected,
}: {
  filters: ListContext;
  onFilters: (patch: Partial<ListContext>) => void;
  counts?: PublicationCounts;
  onRefresh: () => Promise<unknown>;
  /** Publicações marcadas; `null` fora do modo de seleção. */
  selected: string[] | null;
  onSelected: Dispatch<SetStateAction<string[] | null>>;
}) {
  const perms = usePerms();
  const toast = useToast();
  const { treat, treatMany } = useTreatment();
  const searches = useSearches();
  const [filtering, setFiltering] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = useCursorList<Publication, PublicationsPage>({
    queryKey: [...LISTS, filters.kind, filters.status, filters.q, filters.period],
    fetchPage: (cursor, signal) => fetchPage(filters, 30, cursor, signal),
  });
  const { items, total = 0, query } = list;
  const analyses = useListAnalyses(items.map((item) => item.id));
  const statusLabel = STATUSES.find(({ value }) => value === filters.status)?.label ?? '';
  const period = PERIODS.find(({ value }) => value === filters.period && value !== 'all');
  // Concluídas não mudam mais de situação: não há o que fazer com várias marcadas.
  const selectable = filters.status !== 'ASSIGNED' && !perms.readOnly;

  /** O prazo que o Assistente leu no texto e que ainda não está na agenda. */
  const warningOf = (publication: Publication) => {
    const deadline = analyses[publication.id]?.deadline;
    return deadline ? pendingWarning([{ type: 'DEADLINE', ...deadline }], publication) : null;
  };

  const treatOne = async (publication: Publication, action: Treatment) => {
    const warning = action === 'complete' ? warningOf(publication) : null;
    return (await confirmTreatment(action, { warning })) && treat(publication.id, action);
  };

  /** Só depois de um pedido: quem cancelou ou trocou de aba no meio não vê a seleção de antes voltar. */
  const replaceSelection = (ids: string[] | null) =>
    onSelected((current) => (current === selected ? ids : current));

  const treatSelected = async (action: Treatment) => {
    if (!selected?.length) return;
    const count = selected.length;
    const pending =
      action === 'complete' ? items.filter((item) => selected.includes(item.id) && warningOf(item)) : [];
    const [first] = pending;
    const warning = !first ? null : count === 1 ? warningOf(first) : pendingInMany(pending.length, count);
    if (!(await confirmTreatment(action, { count, warning }))) return;
    setBusy(true);
    const failed = await treatMany(selected, action);
    setBusy(false);
    replaceSelection(failed.length ? failed : null);
  };

  const selectAll = async () => {
    if (items.length >= total) return onSelected(items.map((item) => item.id));
    setBusy(true);
    const notice = toast.loading('Selecionando todos os resultados…');
    try {
      const ids = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await fetchPage(filters, 100, cursor);
        page.items.forEach((item) => ids.add(item.id));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      replaceSelection([...ids]);
      toast.success(ids.size === 1 ? '1 resultado selecionado.' : `${ids.size} resultados selecionados.`, {
        id: notice,
      });
    } catch (error) {
      toast.error(error, { id: notice });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PagedList
        list={list}
        testID="publicacoes"
        onRefresh={onRefresh}
        ItemSeparatorComponent={Separator}
        extraData={[selected, busy, analyses]}
        skeleton={
          <View style={styles.side}>
            <SkeletonCards cards={4} />
          </View>
        }
        header={
          <ListHeader>
            <SearchToolbar
              term={filters.q}
              onSearch={(q) => onFilters({ q })}
              placeholder="Pesquisar publicações"
              filterCount={period ? 1 : 0}
              onFilter={() => setFiltering(true)}
              applied={
                period && [
                  {
                    key: 'period',
                    label: `Período: ${period.label}`,
                    onRemove: () => onFilters(ANY_TIME),
                  },
                ]
              }
            />
            <View style={styles.situation}>
              <Button
                title={statusLabel}
                accessibilityLabel={`Situação: ${statusLabel}`}
                variant="neutral"
                menu
                onPress={() => setChoosing(true)}
              />
              {selectable && items.length > 0 && (
                <SelectionLink
                  selected={selected?.length}
                  total={total}
                  disabled={busy}
                  onStart={() => onSelected([])}
                  onAll={() => void selectAll()}
                  onClear={() => onSelected([])}
                />
              )}
            </View>
            {searches.data?.limit === 0 && (
              <Banner>Seu escritório não recebe publicações automáticas.</Banner>
            )}
            {!!query.error && items.length > 0 && <Banner tone="warning">{errorMessage(query.error)}</Banner>}
          </ListHeader>
        }
        renderItem={(item) => (
          <View style={styles.side}>
            <PublicationCard
              publication={item}
              analysis={analyses[item.id]}
              selection={
                selected
                  ? {
                      checked: selected.includes(item.id),
                      disabled: busy,
                      toggle: () =>
                        onSelected(
                          selected.includes(item.id)
                            ? selected.filter((id) => id !== item.id)
                            : [...selected, item.id],
                        ),
                    }
                  : undefined
              }
              onOpen={() => router.push(publicationHref(item.id, filters))}
              onTreat={perms.readOnly ? undefined : (action) => treatOne(item, action)}
              onSelect={selectable ? () => onSelected([item.id]) : undefined}
              onSuggested={
                item.status === 'RECEIVED' && analyses[item.id]?.deadline
                  ? () => router.push(assignHref(item.id, analyses[item.id].deadline ?? undefined))
                  : undefined
              }
            />
          </View>
        )}
        empty={
          filters.q || period ? (
            <EmptyState
              illustration="filter"
              title="Nenhuma publicação encontrada"
              description="Verifique os filtros selecionados."
            />
          ) : filters.status === 'RECEIVED' ? (
            <EmptyState
              illustration="alerts-ok"
              title="Tudo tratado por aqui!"
              description="Não há publicações aguardando tratamento."
            />
          ) : (
            <EmptyState
              illustration="publications"
              title={`Nenhuma publicação ${filters.status === 'ASSIGNED' ? 'concluída' : 'dispensada'}`}
            />
          )
        }
      />
      {selected && (
        <SelectionBar
          received={filters.status === 'RECEIVED'}
          disabled={busy || !selected.length}
          onTreat={(action) => void treatSelected(action)}
        />
      )}
      <OptionSheet
        open={choosing}
        onClose={() => setChoosing(false)}
        title="Situação"
        options={STATUSES.map(({ value, label }) => ({
          value,
          label: counts ? `${label} (${counts[value].toLocaleString('pt-BR')})` : label,
        }))}
        value={filters.status}
        onSelect={(status) => status && onFilters({ status })}
      />
      <FilterSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        initial={{ period: filters.period }}
        cleared={ANY_TIME}
        onApply={onFilters}
      >
        {(draft, change) => (
          <Field label="Período">
            <RadioGroup
              value={draft.period}
              onChange={(value) => change({ period: value })}
              options={PERIODS}
            />
          </Field>
        )}
      </FilterSheet>
    </>
  );
}

const Separator = () => <View style={styles.separator} />;

/** Ao lado da situação: entra na seleção e, nela, marca todos os resultados ou desmarca. */
function SelectionLink({
  selected,
  total,
  disabled,
  onStart,
  onAll,
  onClear,
}: {
  /** Quantas estão marcadas; vazio fora do modo de seleção. */
  selected: number | undefined;
  total: number;
  disabled: boolean;
  onStart: () => void;
  onAll: () => void;
  onClear: () => void;
}) {
  if (selected === undefined) return <Button title="Selecionar" variant="link" onPress={onStart} />;
  if (selected >= total)
    return <Button title="Limpar seleção" variant="link" disabled={disabled} onPress={onClear} />;
  return (
    <Button
      title={total === 1 ? 'Selecionar o resultado' : `Selecionar todas (${total.toLocaleString('pt-BR')})`}
      accessibilityLabel={`Selecionar todas as ${publicationsCount(total)}`}
      variant="link"
      disabled={disabled}
      onPress={onAll}
    />
  );
}

/** Distância normal dos avisos até o fim da tela. */
const TOAST_GAP = 52;

/** Ações das publicações marcadas, no lugar da barra de abas. */
function SelectionBar({
  received,
  disabled,
  onTreat,
}: {
  received: boolean;
  disabled: boolean;
  onTreat: (action: Treatment) => void;
}) {
  const { raise } = useToast();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState(0);
  // Esta barra ocupa o lugar da barra de abas enquanto a pessoa escolhe.
  useHiddenTabBar(focused);
  // O aviso do que falhou fica acima da barra, para a pessoa poder tentar de novo.
  useEffect(
    () => (focused && height ? raise(height - insets.bottom - TOAST_GAP) : undefined),
    [focused, height, insets.bottom, raise],
  );
  return (
    <View
      style={[styles.bar, { paddingBottom: Math.max(insets.bottom, space.md) }]}
      onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
    >
      <View style={styles.barContent}>
        {received ? (
          <>
            <Button
              title="Concluir"
              style={styles.action}
              disabled={disabled}
              onPress={() => onTreat('complete')}
            />
            <Button
              title="Dispensar"
              variant="neutral"
              style={styles.action}
              disabled={disabled}
              onPress={() => onTreat('discard')}
            />
          </>
        ) : (
          <Button
            title="Restaurar"
            style={styles.action}
            disabled={disabled}
            onPress={() => onTreat('restore')}
          />
        )}
        <IconButton
          icon="ellipsis-h"
          label="Mais ações das selecionadas"
          variant="neutral"
          disabled={disabled}
          onPress={() =>
            showMenu([
              {
                label: 'Não é do escritório (excluir)',
                destructive: true,
                onPress: () => onTreat('exclude'),
              },
            ])
          }
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  side: { paddingHorizontal: space.lg },
  separator: { height: space.md },
  situation: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  bar: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    borderTopWidth: hairline,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  // Com a letra muito grande, um botão desce para outra linha em vez de perder o fim do nome.
  action: { flexGrow: 1, minWidth: '35%' },
  barContent: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
    width: '100%',
    maxWidth: size.content - space.lg * 2,
    alignSelf: 'center',
  },
});
