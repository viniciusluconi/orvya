import { StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { SkeletonRows } from '@/components/Loading';
import { ErrorState } from '@/components/States';
import { openForm } from '@/features/comum/context';
import { usePerms } from '@/lib/auth';
import { weekDays } from '@/lib/calendar';
import { ask } from '@/lib/dialogs';
import { addDaysIso } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { column, useLayout } from '@/theme';
import type { Activity } from '../types';
import type { ActivityMenu } from '../useActivityActions';
import { swipeGesture } from './swipe';
import { Timeline } from './Timeline';
import type { Agenda } from './useAgenda';
import { WeekStrip } from './WeekStrip';

const NONE: Activity[] = [];

/** Os sete dias em cima e as horas embaixo: as do dia escolhido, no iPhone; as da semana inteira, no iPad. */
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
  const { wide } = useLayout();
  const { day } = state;
  const shown = wide ? weekDays(day) : [day];
  const swipe = swipeGesture('day-swipe', (direction) => {
    haptics.selection();
    go({ day: addDaysIso(day, direction * shown.length) });
  });
  const create = async (date: string, time: string) => {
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
    if (tipo) openForm('/atividades/nova', {}, { tipo, data: date, hora: time });
  };
  return (
    <View style={styles.week}>
      <WeekStrip day={day} today={today} days={days} aligned={wide} onSelect={(next) => go({ day: next })} />
      {query.data === undefined ? (
        query.error ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <SkeletonRows rows={6} />
        )
      ) : (
        <GestureDetector gesture={swipe}>
          <View style={styles.fill} collapsable={false}>
            <Timeline
              key={shown[0]}
              days={shown.map((iso) => ({ day: iso, items: days.get(iso) ?? NONE }))}
              today={today}
              onOpen={onOpen}
              menuOf={menuOf}
              onMore={(date) => go({ view: 'lista', day: date, range: { from: date, to: date } })}
              onCreate={perms.readOnly ? undefined : (date, time) => void create(date, time)}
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
  week: { flex: 1, ...column },
});
