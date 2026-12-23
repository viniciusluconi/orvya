import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeaderButton, HeaderIcons } from '@/components/Header';
import { GroupedList, ListHeader } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Segmented, Tabs } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { showMenu } from '@/lib/dialogs';
import { isOffline } from '@/lib/errors';
import { plural } from '@/lib/format';
import { openHref } from '@/lib/links';
import { useCursorList, useRefetchOnFocus, type CursorPage } from '@/lib/lists';
import { colors, hairline, space } from '@/theme';
import { destinationOf, type Destination } from './access';
import { AlertSheet } from './AlertSheet';
import {
  emptyTitle,
  readingFilter,
  READINGS,
  tabFilter,
  tabsOf,
  unreadOf,
  type AlertTab,
  type Reading,
} from './filters';
import { LinkedAlert } from './LinkedAlert';
import { NotificationRow } from './NotificationRow';
import { groupByDay } from './presentation';
import { PushInvite } from './PushInvite';
import { SelectionBar } from './SelectionBar';
import type { AlertRow } from './types';
import { useAlertMarks } from './useAlertMarks';
import { useAlertSelection } from './useAlertSelection';
import { useMinute } from './useMinute';
import { useAlertCounts } from './useUnreadCount';

/** Notificações: categorias, leitura, importantes e ações em várias, com o registro de cada uma a um toque. */
export function NotificationsScreen() {
  const perms = usePerms();
  const now = useMinute();
  const { aviso } = useLocalSearchParams<{ aviso?: string }>();
  const { data: counts } = useAlertCounts();
  const [tab, setTab] = useState<AlertTab>('ALL');
  const [reading, setReading] = useState<Reading>('ALL');
  /** Notificação sem tela no app, com o texto numa folha. */
  const [shown, setShown] = useState<{ alert: AlertRow; reason: Destination['reason'] } | null>(null);
  const [showing, setShowing] = useState(false);

  const filter = { ...tabFilter(tab), ...readingFilter(reading) };
  const scope = JSON.stringify(filter);
  const { items, total, query, loadMore } = useCursorList<AlertRow>({
    queryKey: ['alerts', 'list', filter],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<AlertRow>>('/alerts', { ...filter, limit: 30, cursor }, { signal }),
    keepPrevious: false,
  });
  const marks = useAlertMarks(items, scope);
  const selection = useAlertSelection({ rows: marks.items, total, hasMore: query.hasNextPage, filter });
  const unread = unreadOf(tab, counts);

  useRefetchOnFocus(query);

  const change = (next: { tab?: AlertTab; reading?: Reading }) => {
    selection.stop();
    if (next.tab) setTab(next.tab);
    if (next.reading) setReading(next.reading);
  };

  const open = (row: AlertRow) => {
    if (!row.readAt) void marks.apply('read', row);
    const { href, reason } = destinationOf(row.link, perms);
    if (href) {
      openHref(href);
      return;
    }
    setShown({ alert: row, reason });
    setShowing(true);
  };

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={
          selection.active
            ? {
                title: selection.count
                  ? plural(selection.count, 'selecionada', 'selecionadas')
                  : 'Selecionar',
                headerLeft: () => (
                  <HeaderButton title="Cancelar" disabled={marks.busy} onPress={selection.stop} />
                ),
                headerRight: () => (
                  <HeaderButton
                    title={selection.everything ? 'Nenhuma' : 'Todas'}
                    accessibilityLabel={selection.everything ? 'Limpar seleção' : 'Selecionar todas'}
                    disabled={marks.busy || selection.busy}
                    onPress={selection.toggleAll}
                  />
                ),
              }
            : {
                title: 'Notificações',
                headerLeft: undefined,
                headerRight: () => (
                  <HeaderIcons
                    items={[
                      {
                        icon: 'check-double',
                        label: 'Marcar todas como lidas',
                        disabled: marks.busy || !unread,
                        onPress: () => void marks.markAll(true, tabFilter(tab)),
                      },
                      {
                        icon: 'ellipsis-h',
                        label: 'Mais opções',
                        onPress: () =>
                          showMenu([
                            {
                              label: 'Marcar todas como não lidas',
                              // Como no web, só onde aparecem notificações lidas.
                              hidden: reading === 'UNREAD',
                              disabled: marks.busy || (total ?? 0) <= (reading === 'ALL' ? unread : 0),
                              onPress: () => void marks.markAll(false, tabFilter(tab)),
                            },
                            {
                              label: 'Selecionar',
                              hidden: !marks.items.length,
                              onPress: selection.start,
                            },
                            {
                              label: 'Preferências de notificação',
                              onPress: () => router.push('/perfil/notificacoes'),
                            },
                          ]),
                      },
                    ]}
                  />
                ),
              }
        }
      />
      <Tabs items={tabsOf(counts, tab)} value={tab} onChange={(value) => change({ tab: value })} />
      <GroupedList
        // Outro filtro é outra lista: começa do topo.
        key={scope}
        testID="notificacoes"
        sections={groupByDay(marks.items, now)}
        loading={query.isPending}
        error={query.data ? undefined : query.error}
        more={{ query, loadMore }}
        onRefresh={() => {
          marks.reset();
          return marks.refresh();
        }}
        header={
          <>
            <PushInvite />
            <ListHeader>
              <Segmented
                accessibilityLabel="Filtrar por leitura"
                items={READINGS}
                value={reading}
                onChange={(value) => change({ reading: value })}
              />
              {!!query.data && isOffline(query.error) && (
                <Text variant="small" tone="muted" align="center">
                  Sem conexão. Mostrando as últimas notificações.
                </Text>
              )}
            </ListHeader>
          </>
        }
        empty={<EmptyState illustration="notifications" title={emptyTitle(tab, reading)} />}
        renderHeader={(section) => (
          <Text variant="small" tone="muted" accessibilityRole="header" style={styles.day}>
            {section.title}
          </Text>
        )}
        renderItem={(row) => (
          <NotificationRow
            alert={row}
            now={now}
            selection={selection.active ? { checked: selection.has(row.id) } : undefined}
            onOpen={() => open(row)}
            onToggleRead={() => marks.toggleRead(row)}
            onToggleImportant={() => marks.toggleImportant(row)}
            onSelect={() => selection.toggle(row)}
          />
        )}
      />
      {selection.active && (
        <SelectionBar
          chosen={selection.chosen}
          busy={marks.busy || selection.busy}
          onAction={async (action) => selection.keep(await marks.applyAll(action, selection.chosen))}
        />
      )}
      <AlertSheet
        open={showing}
        onClose={() => setShowing(false)}
        alert={shown?.alert ?? null}
        reason={shown?.reason ?? null}
      />
      <LinkedAlert id={aviso} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  day: {
    paddingHorizontal: space.lg,
    paddingVertical: space.sm - 2,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
});
