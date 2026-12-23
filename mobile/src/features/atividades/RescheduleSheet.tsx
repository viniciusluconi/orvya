import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Button, ButtonRow } from '@/components/Button';
import { MonthCalendar, useToday } from '@/components/Calendar';
import { TimeField } from '@/components/DateFields';
import { Sheet } from '@/components/Sheet';
import { monthOf, nextWeekday } from '@/lib/calendar';
import { addDaysIso } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { space } from '@/theme';
import { inSeries, isTimed, scheduleOf } from './rules';
import type { Activity } from './types';

/** Nova data da atividade: o horário acompanha os eventos e as audiências com hora marcada. */
export function RescheduleSheet({
  open,
  activity,
  onClose,
  onApply,
}: {
  open: boolean;
  activity: Pick<
    Activity,
    'type' | 'title' | 'allDay' | 'dueDate' | 'startAt' | 'endAt' | 'recurrenceRule' | 'recurrenceParentId'
  >;
  onClose: () => void;
  /** `day` vazio tira a data (só tarefas); `time` vem quando há hora marcada. */
  onApply: (day: string | null, time?: string) => void;
}) {
  const today = useToday();
  const timed = isTimed(activity);
  const current = scheduleOf(activity);
  const [day, setDay] = useState(current.day);
  const [time, setTime] = useState<string | null>(current.start || null);
  const [month, setMonth] = useState(() => monthOf(current.day ?? today));
  const choose = (iso: string) => {
    haptics.selection();
    setDay(iso);
    setMonth(monthOf(iso));
  };
  const apply = (next: string | null) => {
    onClose();
    onApply(next, timed && time ? time : undefined);
  };
  const same = day === current.day && (!timed || time === current.start);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Reagendar"
      description={
        inSeries(activity) ? `${activity.title}. Muda só esta data do evento que se repete.` : activity.title
      }
      footer={
        <Button
          title="Reagendar"
          size="lg"
          style={styles.fill}
          haptic
          disabled={!day || same || (timed && !time)}
          onPress={() => apply(day)}
        />
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <MonthCalendar value={day} month={month} onMonthChange={setMonth} onSelect={setDay} />
        <ButtonRow>
          <Button title="Hoje" variant="neutral" size="sm" onPress={() => choose(today)} />
          <Button title="Amanhã" variant="neutral" size="sm" onPress={() => choose(addDaysIso(today, 1))} />
          <Button
            title="Próxima segunda"
            variant="neutral"
            size="sm"
            onPress={() => choose(nextWeekday(today, 1))}
          />
          {activity.type === 'TASK' && current.day && (
            <Button title="Remover a data" variant="neutral" size="sm" onPress={() => apply(null)} />
          )}
        </ButtonRow>
        {timed && <TimeField label="Hora de início" value={time} onChange={setTime} minuteInterval={5} />}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: {
    gap: space.lg,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
});
