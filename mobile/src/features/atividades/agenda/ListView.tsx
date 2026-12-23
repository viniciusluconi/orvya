import { useState, type ReactElement } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { GroupedList, GroupTitle, type ListSection } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { weekdayLabel } from '@/lib/calendar';
import { haptics } from '@/lib/haptics';
import { colors, hairline, size, space } from '@/theme';
import { ActivityRow } from '../ActivityRow';
import { dayLabel } from '../rules';
import type { Activity } from '../types';
import type { Agenda } from './useAgenda';

const PAST = 'past';
const OVERDUE = 'overdue';

/**
 * Lista do período, dividida por dia. Abre em hoje, no mês atual, ou no dia escolhido, nos outros: os dias anteriores do
 * mês ficam recolhidos no começo, com a quantidade à vista, sem esconder o que atrasou.
 */
export function ListView({ agenda, notice }: { agenda: Agenda; notice: ReactElement | null }) {
  const { state, today, range, items, days, query } = agenda;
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={section.title}
            accessibilityState={{ expanded: pastOpen }}
            onPress={() => {
              haptics.selection();
              setChoice({ month, open: !pastOpen });
            }}
            style={({ pressed }) => [styles.header, pressed && { backgroundColor: colors.neutral }]}
          >
            <Text variant="strong" tone={late ? 'danger' : 'default'} style={styles.fill}>
              {section.title}
            </Text>
            <Icon name={pastOpen ? 'angle-up' : 'angle-down'} size={18} color={colors.muted} />
          </Pressable>
        ) : (
          <DayHeader day={section.key} title={section.title} />
        )
      }
      loading={query.isPending}
      error={query.data ? undefined : query.error}
      onRefresh={() => query.refetch()}
      header={notice ?? undefined}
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

/** "Hoje, 22 Dez 2026" e, à direita, o dia da semana. */
export function DayHeader({ day, title }: { day: string; title: string }) {
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={`${title}, ${weekdayLabel(day)}`}
      style={styles.header}
    >
      <Text variant="strong" style={styles.fill}>
        {title}
      </Text>
      <Text variant="small" tone="muted">
        {weekdayLabel(day)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: size.touch,
    paddingHorizontal: space.lg,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
});
