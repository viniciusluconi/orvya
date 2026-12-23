import { router, useScrollToTop, type Href } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View, type SectionList } from 'react-native';
import { Button } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { SkeletonRows } from '@/components/Loading';
import { GroupedList } from '@/components/Screen';
import { Banner, EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { ActivityRow } from '@/features/atividades/ActivityRow';
import { useTaskLists } from '@/features/atividades/queries';
import type { TaskList } from '@/features/atividades/types';
import { useAddMenu } from '@/features/comum/addActions';
import { FinancialOverview } from '@/features/financeiro/FinancialOverview';
import { PlatformNotice } from '@/features/notificacoes/PlatformNotice';
import { ViewTabs, type ViewChoice } from '@/features/visoes/ViewTabs';
import { usePerms } from '@/lib/auth';
import { isOffline } from '@/lib/errors';
import { colors, space } from '@/theme';
import { GroupHeading, useActivityGroups } from './ActivityGroups';
import { HomeCalendar } from './HomeCalendar';
import { HomeHeader } from './HomeHeader';
import { QueueShortcuts } from './QueueShortcuts';
import { SummaryCards } from './SummaryCards';
import { useActivities, useAnyActivity, useHomeRefresh, useSummary } from './queries';
import { homeGroups } from './rules';

/** Abas fixas do web, antes das visões salvas. */
const VIEWS: ViewChoice[] = [
  { id: 'all', name: 'Todos', icon: 'tasks', params: {} },
  { id: 'mine', name: 'Meus', icon: 'user-check', params: { mine: 'true' } },
  { id: 'unassigned', name: 'Sem responsável', icon: 'user-slash', params: { unassigned: 'true' } },
];

export function HomeScreen() {
  const today = useToday();
  // Tocar na aba em que já se está volta ao topo, como nos apps do iPhone.
  const list = useRef<ComponentRef<typeof SectionList>>(null);
  useScrollToTop(useRef({ scrollToTop: () => list.current?.getScrollResponder()?.scrollTo({ y: 0 }) }));
  const [view, setView] = useState(VIEWS[0]);
  const refresh = useHomeRefresh();
  const summary = useSummary(today);
  const lists = useTaskLists();
  const activities = useActivities(view.params, today);
  const { items, query, total } = activities;

  const listId = view.params.list;
  const unfiltered = !listId && !view.params.mine && !view.params.unassigned;
  const any = useAnyActivity(unfiltered && total === 0);
  const deciding = unfiltered && total === 0 && any.isPending;
  const firstUse = unfiltered && total === 0 && any.data === false;

  const title = listId
    ? (lists.data?.find(({ id }) => id === listId)?.name ?? 'Lista de tarefas')
    : 'Atividades de hoje';
  const groups = useActivityGroups(homeGroups(items, query.hasNextPage, title));
  const offline = [summary, query].some(({ data, error }) => !!data && isOffline(error));

  return (
    <View style={styles.screen}>
      <HomeHeader />
      <PlatformNotice />
      <GroupedList
        ref={list}
        testID="inicio"
        {...groups}
        renderItem={(activity) => <ActivityRow activity={activity} />}
        header={
          <HomeTop
            offline={offline}
            // Numa visão salva de uma fila, o atalho leva às ações dela.
            queues={(lists.data ?? []).filter(({ id, isQueue }) => isQueue && (!listId || id === listId))}
            view={view}
            onOpenView={setView}
          />
        }
        loading={query.isPending || deciding}
        error={query.data ? null : query.error}
        skeleton={
          <View>
            <GroupHeading title={title} />
            <SkeletonRows rows={5} />
          </View>
        }
        empty={
          firstUse ? (
            <FirstUse />
          ) : (
            <View>
              <GroupHeading title={title} />
              <NothingToday list={!!listId} />
            </View>
          )
        }
        onRefresh={refresh}
        more={activities}
        footer={<HomeCalendar />}
      />
    </View>
  );
}

/** Tudo o que vem antes das atividades: avisos, números, financeiro, visões e filas. */
function HomeTop({
  offline,
  queues,
  view,
  onOpenView,
}: {
  offline: boolean;
  queues: TaskList[];
  view: ViewChoice;
  onOpenView: (view: ViewChoice) => void;
}) {
  const perms = usePerms();
  return (
    <View style={styles.top}>
      <View style={styles.blocks}>
        {offline && (
          <Text variant="small" tone="muted" align="center" accessibilityLiveRegion="polite">
            Sem conexão. Mostrando os últimos dados.
          </Text>
        )}
        {perms.readOnly && (
          <Banner tone="gray" title="Escritório em modo somente leitura">
            No momento só é possível consultar as informações.
          </Banner>
        )}
        <SummaryCards />
        {perms.can('financial.access') && <FinancialOverview />}
      </View>
      <ViewTabs module="TASKS" defaults={VIEWS} value={view.id} onOpen={onOpenView} />
      {queues.length > 0 && (
        <View style={styles.queues}>
          <QueueShortcuts queues={queues} />
        </View>
      )}
    </View>
  );
}

function NothingToday({ list }: { list: boolean }) {
  return (
    <View style={styles.nothing}>
      <EmptyState
        compact
        illustration="tasks"
        title={list ? 'Nenhuma tarefa nesta lista.' : 'Nenhuma atividade para hoje nem atrasada.'}
      />
      {!list && (
        <Button
          title="Ver a agenda da semana"
          variant="link"
          onPress={() => router.navigate({ pathname: '/agenda', params: { visao: 'semana' } })}
        />
      )}
    </View>
  );
}

/** Escritório ainda sem nenhuma atividade. */
function FirstUse() {
  const add = useAddMenu(['TASK', 'EVENT', 'DEADLINE', 'HEARING'], {}, 'Adicionar atividade');
  return (
    <View style={styles.nothing}>
      <EmptyState
        illustration="tasks"
        title="Comece adicionando suas atividades"
        action={add.available ? { label: 'Adicionar atividade', onPress: add.open } : undefined}
      />
      <Button
        title="Saiba mais sobre o Início"
        variant="link"
        style={styles.learnMore}
        onPress={() => router.push('/suporte' as Href)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  top: { gap: space.sm },
  blocks: { gap: space.lg, padding: space.lg },
  queues: { paddingHorizontal: space.lg, paddingTop: space.sm },
  nothing: { alignItems: 'center', paddingBottom: space.lg },
  // O estado vazio de tela inteira termina com um respiro grande.
  learnMore: { marginTop: -space.xxl },
});
