import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { Text } from '@/components/Text';
import { dayMonthLabel, weekDays, weekdayLabel, weekdayOf, WEEKDAYS_SHORT, capitalize } from '@/lib/calendar';
import { addDaysIso, plural } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { activityColors, colors, hairline, radius, size, space } from '@/theme';
import type { Activity } from '../types';
import { swipeGesture } from './swipe';

/** Três pontos; dois quando o "+N" tem dois algarismos, para caber na coluna de uma tela estreita. */
const marksOf = (total: number) => (total > 12 ? 2 : 3);

/** Os sete dias da semana, com pontos na cor de cada atividade. Arrastar para o lado troca de semana. */
export function WeekStrip({
  day,
  today,
  days,
  onSelect,
}: {
  day: string;
  today: string;
  days: Map<string, Activity[]>;
  onSelect: (day: string) => void;
}) {
  const swipe = swipeGesture('week-swipe', (direction) => {
    haptics.selection();
    onSelect(addDaysIso(day, 7 * direction));
  });
  return (
    <GestureDetector gesture={swipe}>
      <View style={styles.strip} collapsable={false}>
        {weekDays(day).map((iso) => {
          const items = days.get(iso) ?? [];
          const isToday = iso === today;
          const selected = iso === day;
          return (
            <Pressable
              key={iso}
              testID={`week-day-${iso}`}
              accessibilityRole="button"
              accessibilityLabel={[
                `${weekdayLabel(iso)}, ${dayMonthLabel(iso)}`,
                items.length > 0 && plural(items.length, 'atividade', 'atividades'),
                isToday && 'hoje',
              ]
                .filter(Boolean)
                .join(', ')}
              accessibilityState={{ selected }}
              onPress={() => {
                haptics.selection();
                onSelect(iso);
              }}
              style={styles.day}
            >
              <Text variant="small" tone={selected ? 'default' : 'muted'} maxFontSizeMultiplier={1.2}>
                {capitalize(WEEKDAYS_SHORT[weekdayOf(iso)])}
              </Text>
              <View
                style={[
                  styles.circle,
                  // Hoje continua preto quando escolhido, como na grade do mês.
                  (isToday || selected) && { backgroundColor: isToday ? colors.navy : colors.primary },
                ]}
              >
                <Text
                  variant="input"
                  tone={isToday || selected ? 'inverse' : 'default'}
                  maxFontSizeMultiplier={1.2}
                >
                  {Number(iso.slice(8))}
                </Text>
              </View>
              <View style={styles.marks}>
                {items.slice(0, marksOf(items.length)).map((item) => (
                  <View
                    key={item.id}
                    style={[
                      styles.mark,
                      { backgroundColor: activityColors[item.type] },
                      item.status !== 'OPEN' && styles.dim,
                    ]}
                  />
                ))}
                {items.length > marksOf(items.length) && (
                  <Text variant="tiny" tone="muted" maxFontSizeMultiplier={1}>
                    {`+${Math.min(items.length - marksOf(items.length), 99)}`}
                  </Text>
                )}
              </View>
            </Pressable>
          );
        })}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    paddingHorizontal: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  day: { flex: 1, alignItems: 'center', gap: 2, minHeight: size.touch, paddingVertical: space.xs },
  circle: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  marks: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 14 },
  mark: { width: 6, height: 6, borderRadius: 3 },
  dim: { opacity: 0.4 },
});
