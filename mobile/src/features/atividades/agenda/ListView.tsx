import { useState, type ReactElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Chevron } from '@/components/Chevron';
import { GroupedList, GroupTitle, type ListSection } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { useBackdrop } from '@/components/Surface';
import { Text } from '@/components/Text';
import { weekdayLabel } from '@/lib/calendar';
import { haptics } from '@/lib/haptics';
import { colors, size, space } from '@/theme';
import { ActivityRow } from '../ActivityRow';
import { QueueShortcuts } from '../filas/QueueShortcuts';
import { StartRunButton } from '../percurso/StartRunButton';
import { useTaskLists } from '../queries';
import { dayLabel } from '../rules';
import type { Activity } from '../types';
import type { Agenda } from './useAgenda';

const PAST = 'past';
const OVERDUE = 'overdue';

/**
 * Lista do período, dividida por dia. Abre em hoje, no mês atual, ou no dia escolhido, nos outros: os dias anteriores do
 * mês ficam recolhidos no começo, com a quantidade à vista, sem esconder o que atrasou. É a primeira tela do app: traz também
 * os atalhos das filas da equipe e o percurso, uma a uma, das atividades de hoje e das atrasadas.
 */
export function ListView({
  agenda,
  chips,
  notice,
}: {
  agenda: Agenda;
  /** Etiquetas dos filtros em vigor. */
  chips: ReactNode;
  notice: ReactElement | null;
}) {
  const { state, today, range, items, days, query } = agenda;
  const backdrop = useBackdrop();
  const queues = (useTaskLists().data ?? []).filter(({ isQueue }) => isQueue);
  // O percurso é o do escritório todo: num período ou com filtros, contaria outra coisa.
  const guided = !state.range && !state.overdue && state.filters.status === 'OPEN';
  /** Se a pessoa abriu ou recolheu os dias anteriores, em qual mês. */
  const [choice, setChoice] = useState<{ month: string; open: boolean } | null>(null);
  const { status } = state.filters;
  const month = range?.from ?? '';
  const current = !!range && range.from <= today && today <= range.to;
  let pastOpen = false;
  const late = current && status === 'OPEN';
  const sections: ListSection<Activity>[] = [];
  if (!range) {
    if (items.length) sections.push({ key: OVERDUE, title: 'Atividades atrasadas', data: items });
  } else {
    const dates = [...days.keys()].sort();
    const past = state.range ? [] : dates.filter((date) => date < (current ? today : state.day));
    const count = past.reduce((sum, date) => sum + days.get(date)!.length, 0);
    // Sem nada depois deles, os dias anteriores já aparecem abertos.
    pastOpen = choice?.month === month ? choice.open : past.length === dates.length;
    if (count)
      sections.push({
        key: PAST,
        title: `${late ? 'Atrasadas neste mês' : 'Dias anteriores'} (${count.toLocaleString('pt-BR')})`,
        data: pastOpen ? past.flatMap((date) => days.get(date)!) : [],
      });
    for (const date of dates.slice(past.length))
      sections.push({ key: date, title: dayLabel(date, today), data: days.get(date)! });
  }
  return (
    <GroupedList
      testID="agenda-lista"
      sections={sections}
      renderItem={(item, section) => (
        <ActivityRow
          activity={item}
          hideDay={section.key !== PAST && section.key !== OVERDUE}
          stays={status === 'ALL' && !state.overdue}
          last={item === section.data[section.data.length - 1]}
        />
      )}
      renderHeader={(section) =>
        section.key === OVERDUE ? (
          <GroupTitle title={section.title} count={section.data.length} tone="danger" />
        ) : section.key === PAST ? (
          <View style={[styles.past, { backgroundColor: backdrop }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={section.title}
              accessibilityState={{ expanded: pastOpen }}
              onPress={() => {
                haptics.selection();
                setChoice({ month, open: !pastOpen });
              }}
              style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
            >
              <Text variant="strong" tone={late ? 'danger' : 'default'}>
                {section.title}
              </Text>
              <Chevron open={pastOpen} color={late ? colors.danger : colors.action} />
            </Pressable>
            {late && guided && <StartRunButton scope="overdue" />}
          </View>
        ) : (
          <DayHeader
            day={section.key}
            title={section.title}
            action={section.key === today && guided && <StartRunButton scope="today" />}
          />
        )
      }
      loading={query.isPending}
      error={query.data ? undefined : query.error}
      onRefresh={() => query.refetch()}
      header={
        <>
          {(!!chips || queues.length > 0) && (
            <View style={styles.top}>
              {chips}
              <QueueShortcuts queues={queues} />
            </View>
          )}
          {notice}
        </>
      }
      empty={
        <EmptyState
          illustration="calendar"
          title="Nenhuma atividade encontrada"
          description="Verifique os filtros selecionados."
        />
      }
    />
  );
}

/** "Hoje, 22 Dez 2026" e, ao lado, o dia da semana. */
export function DayHeader({ day, title, action }: { day: string; title: string; action?: ReactNode }) {
  return (
    <View style={[styles.header, { backgroundColor: useBackdrop() }]}>
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={`${title}, ${weekdayLabel(day)}`}
        style={styles.day}
      >
        <Text variant="strong">{title}</Text>
        <Text variant="small" tone="muted">
          {weekdayLabel(day)}
        </Text>
      </View>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { gap: space.sm + 2, paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: space.xs },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: size.touch,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  day: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
  past: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: size.touch,
    paddingHorizontal: space.lg,
  },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: size.touch, flexShrink: 1 },
  pressed: { opacity: 0.5 },
});
