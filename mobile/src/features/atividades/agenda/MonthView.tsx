import type { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { MonthCalendar, type DayMark } from '@/components/Calendar';
import { GroupedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { monthOf } from '@/lib/calendar';
import { activityColors, space } from '@/theme';
import { ActivityRow } from '../ActivityRow';
import { dayLabel } from '../rules';
import type { Activity } from '../types';
import { DayHeader } from './ListView';
import { dayInMonth } from './rules';
import type { Agenda } from './useAgenda';

const NONE: Activity[] = [];

/** Mês em grade, com um ponto por atividade, e embaixo a lista do dia escolhido. */
export function MonthView({ agenda, notice }: { agenda: Agenda; notice: ReactElement | null }) {
  const { state, go, today, days, query } = agenda;
  const { day, filters } = state;
  const items = days.get(day) ?? NONE;
  const marks: Record<string, DayMark[]> = {};
  for (const [iso, list] of days)
    marks[iso] = list.map((item) => ({ color: activityColors[item.type], dim: item.status !== 'OPEN' }));
  return (
    <GroupedList
      testID="agenda-mes"
      sections={items.length ? [{ key: day, title: '', data: items }] : []}
      renderItem={(item) => (
        <ActivityRow
          activity={item}
          hideDay
          stays={filters.status === 'ALL'}
          last={item === items[items.length - 1]}
        />
      )}
      renderHeader={() => <View />}
      loading={query.isPending}
      error={query.data ? undefined : query.error}
      onRefresh={() => query.refetch()}
      header={
        <>
          {notice}
          <MonthCalendar
            header="none"
            compact
            value={day}
            month={monthOf(day)}
            marks={marks}
            noun={['atividade', 'atividades']}
            onMonthChange={(month) =>
              // O toque num dia do mês vizinho já escolheu o dia; o gesto lateral abre o mês em hoje ou no dia 1º.
              go((current) => (monthOf(current.day) === month ? {} : { day: dayInMonth(month, today) }))
            }
            onSelect={(next) => go({ day: next })}
            style={styles.calendar}
          />
          <DayHeader day={day} title={dayLabel(day, today)} />
        </>
      }
      empty={
        <EmptyState
          compact
          illustration="calendar"
          title="Nenhuma atividade encontrada"
          description="Verifique os filtros selecionados."
        />
      }
    />
  );
}

const styles = StyleSheet.create({ calendar: { paddingHorizontal: space.sm } });
