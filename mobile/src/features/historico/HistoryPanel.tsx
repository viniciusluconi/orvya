import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SkeletonRows } from '@/components/Loading';
import { SelectField } from '@/components/Select';
import { EmptyState, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { useRefresh } from '@/lib/lists';
import { useRefreshAreas, type Area } from '@/lib/refresh';
import { colors, size, space } from '@/theme';
import { HistoryRow, type HistoryItem } from './HistoryRow';
import { excerpt, valueText } from './values';

/** Fichas com histórico de cada campo. */
export type HistoryEntity = 'CONTACT' | 'MATTER' | 'CONSULTATION' | 'ENTRY';

/** Área da ficha, para o valor restaurado aparecer nela. */
const AREAS: Record<HistoryEntity, Area> = {
  CONTACT: 'contacts',
  MATTER: 'matters',
  CONSULTATION: 'consultations',
  ENTRY: 'financial',
};

const pathOf = (entity: HistoryEntity, id: string) => `/history/${entity}/${encodeURIComponent(id)}`;

/** Uma gravação altera vários campos, e cada um é uma linha. */
const keyOf = (item: HistoryItem) => `${item.auditId} ${item.field ?? ''}`;

/** Alterações de um registro, campo a campo, da mais nova para a mais antiga. Ocupa a área que recebe e rola sozinho. */
export function HistoryPanel({
  entity,
  id,
  title,
}: {
  entity: HistoryEntity;
  id: string;
  /** Nome do registro acima das alterações, quando a tela não o mostra. */
  title?: string;
}) {
  const insets = useSafeAreaInsets();
  const perms = usePerms();
  const [field, setField] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ['history', entity, id],
    queryFn: ({ signal }) => api.get<HistoryItem[]>(pathOf(entity, id), undefined, { signal }),
  });
  useRefetchOnFocus(query);
  const refresh = useRefresh(() => query.refetch());
  const { restoring, restore } = useRestore(entity, id);

  const items = query.data ?? [];
  const labels = new Map(items.flatMap((item) => (item.field ? [[item.field, item.label]] : [])));
  return (
    <FlatList
      data={field ? items.filter((item) => item.field === field) : items}
      keyExtractor={keyOf}
      style={styles.fill}
      contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.xxl }]}
      refreshControl={<RefreshControl {...refresh} tintColor={colors.muted} />}
      ListHeaderComponent={
        title || labels.size > 1 ? (
          <View style={styles.header}>
            {!!title && (
              <Text variant="heading" accessibilityRole="header" numberOfLines={3}>
                {title}
              </Text>
            )}
            {labels.size > 1 && (
              <SelectField
                label="Campo"
                value={field}
                onChange={setField}
                clearLabel="Todos os campos"
                options={[...labels].map(([value, label]) => ({ value, label }))}
              />
            )}
          </View>
        ) : undefined
      }
      ListEmptyComponent={
        query.data ? (
          <EmptyState title="Nenhuma alteração registrada." />
        ) : query.error ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <SkeletonRows />
        )
      }
      renderItem={({ item }) => (
        <HistoryRow
          item={item}
          restoring={restoring === keyOf(item)}
          disabled={!!restoring}
          onRestore={item.restorable && !perms.readOnly ? () => void restore(item) : undefined}
        />
      )}
    />
  );
}

/** "Restaurar": volta o valor de antes de uma alteração. A restauração também fica no histórico. */
function useRestore(entity: HistoryEntity, id: string) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const [restoring, setRestoring] = useState<string | null>(null);
  const running = useRef(false);
  const restore = async (item: HistoryItem) => {
    const before = excerpt(valueText(item.field, item.beforeText) ?? '(vazio)');
    const agreed = await confirm({
      title: `Restaurar ${item.label.toLowerCase()}?`,
      message: `O campo volta a "${before}". A restauração também fica no histórico.`,
      confirmLabel: 'Restaurar',
    });
    if (!agreed || running.current) return;
    running.current = true;
    setRestoring(keyOf(item));
    const toastId = toast.loading('Restaurando valor…');
    try {
      await api.post(`${pathOf(entity, id)}/restore`, { auditId: item.auditId, field: item.field });
      void refresh('history', AREAS[entity]);
      toast.success(`${item.label} restaurado.`, { id: toastId });
    } catch (error) {
      toast.error(error, { id: toastId });
    } finally {
      running.current = false;
      setRestoring(null);
    }
  };
  return { restoring, restore };
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flexGrow: 1, width: '100%', maxWidth: size.content, alignSelf: 'center' },
  header: { gap: space.lg, padding: space.lg },
});
