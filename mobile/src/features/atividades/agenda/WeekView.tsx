import { StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { SkeletonRows } from '@/components/Loading';
import { ErrorState } from '@/components/States';
import { openForm } from '@/features/comum/context';
import { usePerms } from '@/lib/auth';
import { ask } from '@/lib/dialogs';
import { addDaysIso } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import type { Activity } from '../types';
import type { ActivityMenu } from '../useActivityActions';
import { DayTimeline } from './DayTimeline';
import { swipeGesture } from './swipe';
import type { Agenda } from './useAgenda';
import { WeekStrip } from './WeekStrip';

const NONE: Activity[] = [];

/** Semana no celular: os sete dias em cima e as horas do dia escolhido embaixo. */
export function WeekView({
  agenda,
  onOpen,
  menuOf,
}: {
  agenda: Agenda;
  onOpen: (activity: Activity) => void;
  /** Ações de uma atividade, no toque longo. */
  menuOf: ActivityMenu;
}) {
  const perms = usePerms();
  const { state, go, today, days, query } = agenda;
  const { day } = state;
  const swipe = swipeGesture('day-swipe', (direction) => {
    haptics.selection();
    go({ day: addDaysIso(day, direction) });
  });
  const create = async (time: string) => {
    // O horário vem do ponto da grade em que o dedo está, e não de um botão: é uma pergunta, e não um menu.
    const tipo = perms.canCreateActivity('HEARING')
      ? await ask({
          title: `Adicionar às ${time}`,
          answers: [
            { value: 'EVENT' as const, label: 'Evento' },
            { value: 'HEARING' as const, label: 'Audiência' },
          ],
        })
      : 'EVENT';
    if (tipo) openForm('/atividades/nova', {}, { tipo, data: day, hora: time });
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
              menuOf={menuOf}
              onMore={() => go({ view: 'lista', range: { from: day, to: day } })}
              onCreate={perms.readOnly ? undefined : (time) => void create(time)}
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
