import { useEffect, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Icon } from '@/components/Icon';
import { GroupedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { useCursorList, type CursorPage } from '@/lib/lists';
import { colors, hairline, size, space } from '@/theme';
import { ActivityRow } from './ActivityRow';
import type { Activity, ActivityStatus } from './types';

const GROUPS: { status: ActivityStatus; title: string }[] = [
  { status: 'OPEN', title: 'Em aberto' },
  { status: 'DONE', title: 'Concluídas' },
  { status: 'CANCELED', title: 'Canceladas' },
];

/**
 * Atividades de um processo, nos grupos "Em aberto", "Concluídas" e "Canceladas". Ocupa a área que recebe e rola sozinho.
 */
export function ActivitiesPanel({ matterId }: { matterId: string }) {
  const [open, setOpen] = useState<ActivityStatus[]>(['OPEN']);
  const list = useCursorList<Activity>({
    queryKey: ['activities', 'matter', matterId],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<Activity>>(
        '/activities',
        { matterId, status: 'ALL', sort: 'dueDate:asc', limit: 100, cursor },
        { signal },
      ),
    keepPrevious: false,
  });
  // São poucas por processo, e os grupos mostram o total de cada um: vêm todas, página a página.
  const { loadMore, items } = list;
  useEffect(loadMore, [loadMore]);

  const groups = GROUPS.map((group) => ({
    ...group,
    items: items.filter((item) => item.status === group.status),
  })).filter((group) => group.items.length > 0);

  return (
    <GroupedList
      sections={groups.map(({ status, title, items: rows }) => ({
        key: status,
        title: `${title} (${rows.length.toLocaleString('pt-BR')})`,
        data: open.includes(status) ? rows : [],
      }))}
      renderItem={(item, section) => (
        <ActivityRow activity={item} hideRecord last={item === section.data[section.data.length - 1]} />
      )}
      renderHeader={({ key, title }) => {
        const status = key as ActivityStatus;
        const expanded = open.includes(status);
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={title}
            accessibilityState={{ expanded }}
            onPress={() => {
              haptics.selection();
              setOpen(expanded ? open.filter((other) => other !== status) : [...open, status]);
            }}
            style={({ pressed }) => [styles.header, pressed && styles.pressed]}
          >
            <Text variant="heading" style={styles.title}>
              {title}
            </Text>
            <Icon name={expanded ? 'angle-up' : 'angle-down'} size={18} color={colors.muted} />
          </Pressable>
        );
      }}
      loading={list.query.isPending}
      error={list.query.data ? undefined : list.query.error}
      onRefresh={() => list.query.refetch()}
      // Uma página que falha aparece no fim, com "Tentar novamente": sem ela, os totais ficariam curtos em silêncio.
      more={list}
      empty={<EmptyState illustration="tasks" title="Nenhuma atividade neste processo" />}
    />
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: size.touch + 6,
    paddingHorizontal: space.lg,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  title: { flex: 1 },
  pressed: { backgroundColor: colors.neutral },
});
