import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { SkeletonRows } from '@/components/Loading';
import { GroupedList } from '@/components/Screen';
import { OptionSheet } from '@/components/Select';
import { EmptyState, QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { ActivityRow } from '@/features/atividades/ActivityRow';
import { useTaskLists } from '@/features/atividades/queries';
import type { Activity, TaskList } from '@/features/atividades/types';
import { useMembers, useTeams } from '@/features/comum/lookups';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { api } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { ApiError } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { useRefreshAreas } from '@/lib/refresh';
import { activityColors, colors, hairline, space } from '@/theme';
import { useActivityGroups } from './ActivityGroups';
import { useActivities } from './queries';
import { taskGroups, WAITING } from './rules';

/** Fila da equipe: as tarefas sem responsável, para pegar ou atribuir, e as demais. Abre também uma lista de tarefas. */
export function QueueScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const lists = useTaskLists();
  const list = lists.data?.find((item) => item.id === id);
  return (
    <>
      <Stack.Screen options={{ title: list?.name ?? 'Lista de tarefas' }} />
      <QueryView query={lists} loading={<SkeletonRows />}>
        {() =>
          list ? (
            <QueueTasks key={list.id} list={list} />
          ) : (
            <EmptyState
              illustration="not-found"
              title="Fila não encontrada"
              description="Ela pode ter sido excluída ou não estar disponível para você."
            />
          )
        }
      </QueryView>
    </>
  );
}

function QueueTasks({ list }: { list: TaskList }) {
  const me = useMe();
  const perms = usePerms();
  const today = useToday();
  const lists = useTaskLists();
  const { all: teams } = useTeams();
  const { active } = useMembers();
  const tasks = useActivities({ list: list.id }, today);
  useRefetchOnFocus(tasks.query);
  const { act, stateOf } = useQueueActions();
  const [assigning, setAssigning] = useState<Activity | null>(null);

  const team = teams.find((candidate) => candidate.id === list.teamId);
  const canClaim = !perms.readOnly && !!team?.memberIds.includes(me.user.id);
  const canManage = !perms.readOnly && list.isQueue && list.canManage;
  const members = active.filter((member) => team?.memberIds.includes(member.userId));

  const groups = taskGroups(tasks.items, tasks.query.hasNextPage, list);
  const sections = useActivityGroups(groups);
  const waiting = groups.find(({ key }) => key === WAITING)?.items.length ?? 0;
  // O que espera responsável aparece inteiro logo na abertura, e não aos poucos entre as outras tarefas.
  const { loadMore } = tasks;
  const incomplete = list.isQueue && waiting < list.unassignedCount;
  useEffect(() => {
    if (incomplete) loadMore();
  }, [incomplete, loadMore]);

  const claim = (task: Activity) =>
    act(`pegar-${task.id}`, async () => {
      await api.post(`/activities/${task.id}/claim`);
      return 'A tarefa é sua agora.';
    });
  const assign = (task: Activity, userId: string) =>
    act(`atribuir-${task.id}`, async () => {
      await api.post(`/activities/${task.id}/assign`, { userId });
      return `Tarefa passada para ${members.find((member) => member.userId === userId)?.name ?? 'o membro'}.`;
    });

  /** Rodízio: avisa cada membro e não tem volta, por isso pergunta antes. */
  const total = Math.max(list.unassignedCount, waiting);
  const distribute = async () => {
    const confirmed = await confirm({
      title: 'Distribuir as tarefas?',
      message:
        total === 1
          ? 'A tarefa sem responsável vai para um membro da equipe.'
          : `As ${total} tarefas sem responsável vão para os membros da equipe, uma de cada vez.`,
      confirmLabel: 'Distribuir',
    });
    if (!confirmed) return;
    await act('distribuir', async () => {
      const { assigned } = await api.post<{ assigned: number }>(`/task-lists/${list.id}/distribute`);
      return assigned === 1 ? '1 tarefa distribuída.' : `${assigned} tarefas distribuídas em rodízio.`;
    });
  };

  return (
    <>
      <GroupedList
        {...sections}
        renderItem={(task, { key }) =>
          key === WAITING && (canClaim || canManage) ? (
            <View style={styles.task}>
              <View style={styles.stripe} />
              <ActivityRow activity={task} last stays />
              <View style={styles.actions}>
                {canClaim && (
                  <Button
                    title="Pegar"
                    size="sm"
                    accessibilityLabel={`Pegar ${task.title}`}
                    {...stateOf(`pegar-${task.id}`)}
                    onPress={() => void claim(task)}
                  />
                )}
                {canManage && members.length > 0 && (
                  <Button
                    title="Atribuir"
                    size="sm"
                    variant="neutral"
                    accessibilityLabel={`Atribuir ${task.title}`}
                    {...stateOf(`atribuir-${task.id}`)}
                    onPress={() => setAssigning(task)}
                  />
                )}
              </View>
            </View>
          ) : (
            <ActivityRow activity={task} />
          )
        }
        header={
          list.isQueue ? (
            <View style={styles.header}>
              <Text tone="muted">
                {`Fila da equipe ${list.teamName ?? ''}. As tarefas ficam sem responsável até alguém pegar.`}
              </Text>
              {canManage && (
                <Button
                  title="Distribuir em rodízio"
                  icon="sync-alt"
                  variant="neutral"
                  style={styles.distribute}
                  {...(total ? stateOf('distribuir') : { disabled: true })}
                  onPress={() => void distribute()}
                />
              )}
            </View>
          ) : undefined
        }
        loading={tasks.query.isPending}
        error={tasks.query.data ? null : tasks.query.error}
        empty={<EmptyState illustration="tasks" title="Nenhuma tarefa nesta lista." />}
        onRefresh={() => Promise.all([lists.refetch(), tasks.query.refetch()])}
        more={tasks}
      />
      <OptionSheet
        open={!!assigning}
        onClose={() => setAssigning(null)}
        title="Atribuir a"
        value={null}
        options={members.map((member) => ({
          value: member.userId,
          label: member.userId === me.user.id ? `${member.name} (eu)` : member.name,
          leading: <Avatar name={member.name} me={member.userId === me.user.id} size={32} />,
        }))}
        onSelect={(userId) => assigning && userId && void assign(assigning, userId)}
      />
    </>
  );
}

/**
 * Uma ação da fila por vez. No fim, com sucesso ou não, a fila é buscada de novo antes de liberar os botões: outra pessoa
 * pode ter pegado a tarefa, e o rodízio não pode ser repetido por engano.
 */
function useQueueActions() {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (key: string, run: () => Promise<string>) => {
    setBusy(key);
    try {
      toast.success(await run());
      haptics.success();
    } catch (error) {
      toast.error((error instanceof ApiError && error.fieldErrors.userId) || error);
    }
    await refresh('activities').catch(() => undefined);
    setBusy(null);
  };
  /** Situação do botão de uma ação: girando na dela e travado nas outras. */
  const stateOf = (key: string) => ({ loading: busy === key, disabled: !!busy && busy !== key });
  return { act, stateOf };
}

/** Onde começa o texto das linhas, depois do círculo de concluir. */
const TEXT_INSET = space.lg + 24 + space.md;

const styles = StyleSheet.create({
  header: { gap: space.md, padding: space.lg, paddingBottom: space.sm },
  distribute: { alignSelf: 'flex-start' },
  task: { borderBottomWidth: hairline, borderBottomColor: colors.border },
  // A faixa do tipo continua ao lado dos botões.
  stripe: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 3,
    zIndex: 1,
    backgroundColor: activityColors.TASK,
  },
  actions: { flexDirection: 'row', gap: space.sm, paddingLeft: TEXT_INSET, paddingBottom: space.md },
});
