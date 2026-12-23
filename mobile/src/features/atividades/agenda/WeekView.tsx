import { StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { SkeletonRows } from '@/components/Loading';
import { ErrorState } from '@/components/States';
import { openForm } from '@/features/comum/context';
import { usePerms } from '@/lib/auth';
import { showMenu } from '@/lib/dialogs';
import { addDaysIso } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import type { Activity } from '../types';
import { DayTimeline } from './DayTimeline';
import { swipeGesture } from './swipe';
import type { Agenda } from './useAgenda';
import { WeekStrip } from './WeekStrip';

const NONE: Activity[] = [];

/** Semana no celular: os sete dias em cima e as horas do dia escolhido embaixo. */
export function WeekView({
  agenda,
  onOpen,
  onMenu,
}: {
  agenda: Agenda;
  onOpen: (activity: Activity) => void;
  onMenu: (activity: Activity) => void;
}) {
  const perms = usePerms();
  const { state, go, today, days, query } = agenda;
  const { day } = state;
  const swipe = swipeGesture('day-swipe', (direction) => {
    haptics.selection();
    go({ day: addDaysIso(day, direction) });
  });
  const create = (time: string) => {
    const add = (tipo: 'EVENT' | 'HEARING') =>
      openForm('/atividades/nova', {}, { tipo, data: day, hora: time });
    showMenu([
      { label: `Novo evento às ${time}`, onPress: () => add('EVENT') },
      {
        label: `Nova audiência às ${time}`,
        hidden: !perms.canCreateActivity('HEARING'),
        onPress: () => add('HEARING'),
      },
    ]);
  };
  return (
    <View style={styles.week}>
      <WeekStrip day={day} today={today} days={days} onSelect={(next) => go({ day: next })} />
      {query.data === undefined ? (
        query.error ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <SkeletonRows rows={6} />
        )
      ) : (
        <GestureDetector gesture={swipe}>
          <View style={styles.fill} collapsable={false}>
            <DayTimeline
              key={day}
              items={days.get(day) ?? NONE}
              isToday={day === today}
              onOpen={onOpen}
              onMenu={onMenu}
              onMore={() => go({ view: 'lista', range: { from: day, to: day } })}
              onCreate={perms.readOnly ? undefined : create}
              onRefresh={() => query.refetch()}
            />
          </View>
        </GestureDetector>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  week: { flex: 1, width: '100%', maxWidth: 900, alignSelf: 'center' },
});
