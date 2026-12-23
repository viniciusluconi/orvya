import { useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { plural, todayIso } from '@/lib/format';
import {
  addMonths,
  capitalize,
  clamp,
  dayMonthLabel,
  FIRST_MONTH,
  isWithin,
  LAST_MONTH,
  monthLabel,
  monthMatrix,
  monthOf,
  MONTHS,
  weekdayLabel,
  WEEKDAYS_SHORT,
} from '@/lib/calendar';
import { haptics } from '@/lib/haptics';
import { colors, radius, size as sizes, space } from '@/theme';
import { IconButton } from './Button';
import { Icon } from './Icon';
import { Text } from './Text';

function watchDay(onChange: () => void) {
  const timer = setInterval(onChange, 30_000);
  const subscription = AppState.addEventListener('change', onChange);
  return () => {
    clearInterval(timer);
    subscription.remove();
  };
}

/** Hoje, no fuso do escritório. Muda sozinho na virada do dia e quando o app volta à frente. */
export const useToday = () => useSyncExternalStore(watchDay, todayIso, todayIso);

/** Ponto do dia na cor do tipo da atividade. */
export interface DayMark {
  color: string;
  /** Mais claro: atividade concluída ou cancelada. */
  dim?: boolean;
}

export interface MonthCalendarProps {
  /** Dia escolhido. */
  value?: string | null;
  /** Mês à vista ('AAAA-MM'). */
  month: string;
  /** Setas, gesto lateral, escolha pelo nome do mês e, com `value`, toque num dia de outro mês. */
  onMonthChange: (month: string) => void;
  onSelect: (iso: string) => void;
  /** Quantidade no canto do dia, só nos dias do próprio mês. */
  counts?: Record<string, number>;
  /** Pontos embaixo do dia: até três e "+N". */
  marks?: Record<string, DayMark[]>;
  /** O que `counts` e `marks` contam, para a leitura em voz alta. */
  noun?: readonly [one: string, many: string];
  /** Primeiro e último dia que podem ser escolhidos, inclusive. */
  min?: string | null;
  max?: string | null;
  /** Só as semanas que têm dias do mês, para sobrar espaço embaixo. Sem isso, sempre seis. */
  compact?: boolean;
  /** Nome do mês no centro, entre as setas; à esquerda, com as setas à direita; ou sem cabeçalho. */
  header?: 'center' | 'left' | 'none';
  style?: StyleProp<ViewStyle>;
}

/** Mês em grade, com a semana começando no domingo. Hoje é o círculo preto, mesmo quando é o dia escolhido. */
export function MonthCalendar({
  value,
  month,
  onMonthChange,
  onSelect,
  counts,
  marks,
  noun = ['compromisso', 'compromissos'],
  min,
  max,
  compact,
  header = 'center',
  style,
}: MonthCalendarProps) {
  const today = useToday();
  const [picking, setPicking] = useState(false);
  const firstMonth = min ? monthOf(min) : FIRST_MONTH;
  const lastMonth = max ? monthOf(max) : LAST_MONTH;
  const canGoBack = month > firstMonth;
  const canGoForward = month < lastMonth;
  const step = (count: 1 | -1) => {
    if (count > 0 ? canGoForward : canGoBack) onMonthChange(addMonths(month, count));
  };

  const swipe = Gesture.Pan()
    .runOnJS(true)
    .withTestId('month-swipe')
    .activeOffsetX([-24, 24])
    .failOffsetY([-12, 12])
    .onEnd((event) => {
      if (Math.abs(event.translationX) > 48) step(event.translationX < 0 ? 1 : -1);
    });

  const weeks = monthMatrix(month).filter((week) => !compact || week.some((iso) => monthOf(iso) === month));

  if (picking)
    return (
      <MonthPicker
        value={month}
        min={firstMonth}
        max={lastMonth}
        onSelect={(next) => {
          setPicking(false);
          if (next !== month) onMonthChange(next);
        }}
        // A mesma altura da grade, para a folha não encolher enquanto o mês é escolhido.
        style={[{ minHeight: sizes.touch + WEEKDAY_HEIGHT + weeks.length * sizes.touch }, style]}
      />
    );

  const title = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={monthLabel(month)}
      accessibilityHint="Escolher mês"
      accessibilityLiveRegion="polite"
      hitSlop={{ left: space.sm, right: space.sm }}
      onPress={() => setPicking(true)}
      style={({ pressed }) => [styles.title, pressed && { backgroundColor: colors.pressed }]}
    >
      <Text variant={header === 'left' ? 'headingMedium' : 'body'} numberOfLines={1}>
        {monthLabel(month)}
      </Text>
      <Icon name="angle-down" size={14} color={colors.muted} />
    </Pressable>
  );
  const previous = (
    <IconButton
      icon="angle-left"
      label="Mês anterior"
      iconSize={16}
      disabled={!canGoBack}
      onPress={() => step(-1)}
    />
  );
  const next = (
    <IconButton
      icon="angle-right"
      label="Próximo mês"
      iconSize={16}
      disabled={!canGoForward}
      onPress={() => step(1)}
    />
  );

  return (
    // A grade carrega a própria raiz de gestos para funcionar em qualquer tela; dentro de outra raiz, vale a de fora.
    <GestureHandlerRootView style={[styles.root, style]}>
      {header === 'center' && (
        <View style={styles.header}>
          {previous}
          {title}
          {next}
        </View>
      )}
      {header === 'left' && (
        <View style={styles.header}>
          {title}
          <View style={styles.arrows}>
            {previous}
            {next}
          </View>
        </View>
      )}
      <GestureDetector gesture={swipe}>
        <View collapsable={false}>
          {/* Cada dia já diz o dia da semana ao VoiceOver. */}
          <View
            style={styles.week}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {WEEKDAYS_SHORT.map((name) => (
              <Text
                key={name}
                variant="small"
                tone="muted"
                align="center"
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
                style={styles.weekday}
              >
                {header === 'center' ? name : capitalize(name)}
              </Text>
            ))}
          </View>
          {weeks.map((week) => (
            <View key={week[0]} style={styles.week}>
              {week.map((iso) => {
                const outside = monthOf(iso) !== month;
                return (
                  <Day
                    key={iso}
                    iso={iso}
                    today={iso === today}
                    selected={iso === value}
                    outside={outside}
                    disabled={!isWithin(iso, min, max)}
                    count={outside ? 0 : (counts?.[iso] ?? 0)}
                    marks={marks && (marks[iso] ?? NO_MARKS)}
                    noun={noun}
                    onPress={() => {
                      haptics.selection();
                      onSelect(iso);
                      if (outside && value !== undefined) onMonthChange(monthOf(iso));
                    }}
                  />
                );
              })}
            </View>
          ))}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const NO_MARKS: DayMark[] = [];
/** Três pontos; dois quando o "+N" tem dois algarismos, para caber na coluna de uma tela estreita. */
const visibleMarks = (total: number) => (total > 12 ? 2 : 3);

function Day({
  iso,
  today,
  selected,
  outside,
  disabled,
  count,
  marks,
  noun,
  onPress,
}: {
  iso: string;
  today: boolean;
  selected: boolean;
  outside: boolean;
  disabled: boolean;
  count: number;
  marks?: DayMark[];
  noun: readonly [string, string];
  onPress: () => void;
}) {
  const total = count || (marks?.length ?? 0);
  const label = [
    `${weekdayLabel(iso)}, ${dayMonthLabel(iso)}`,
    total > 0 && plural(total, ...noun),
    today && 'hoje',
  ];
  const shown = visibleMarks(marks?.length ?? 0);
  const extra = (marks?.length ?? 0) - shown;
  return (
    <Pressable
      testID={`day-${iso}`}
      accessibilityRole="button"
      accessibilityLabel={label.filter(Boolean).join(', ')}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.day, disabled && styles.disabled]}
    >
      {({ pressed }) => (
        <>
          <View
            style={[
              styles.circle,
              pressed && { backgroundColor: colors.pressed },
              selected && { backgroundColor: colors.primary },
              today && { backgroundColor: colors.navy },
            ]}
          >
            <Text
              variant="support"
              tone={today || selected ? 'inverse' : outside ? 'muted' : 'default'}
              maxFontSizeMultiplier={1.3}
            >
              {Number(iso.slice(8))}
            </Text>
            {count > 0 && (
              <View style={[styles.count, count > 99 && styles.countWide]}>
                <Text variant="tiny" maxFontSizeMultiplier={1} style={{ color: colors.icon }}>
                  {count > 99 ? '99+' : count}
                </Text>
              </View>
            )}
          </View>
          {marks && (
            <View style={styles.marks}>
              {marks.slice(0, shown).map((mark, index) => (
                <View
                  key={index}
                  style={[styles.mark, { backgroundColor: mark.color }, mark.dim && styles.markDim]}
                />
              ))}
              {extra > 0 && (
                <Text variant="tiny" tone="muted" maxFontSizeMultiplier={1}>
                  +{Math.min(extra, 99)}
                </Text>
              )}
            </View>
          )}
        </>
      )}
    </Pressable>
  );
}

const YEARS_PER_PAGE = 12;
const FIRST_YEAR = Number(FIRST_MONTH.slice(0, 4));
const LAST_YEAR = Number(LAST_MONTH.slice(0, 4));

export interface MonthPickerProps {
  /** Mês escolhido ('AAAA-MM'). */
  value?: string | null;
  onSelect: (month: string) => void;
  /** Primeiro e último mês que podem ser escolhidos, inclusive. */
  min?: string | null;
  max?: string | null;
  style?: StyleProp<ViewStyle>;
}

/** Doze meses em três colunas, com setas para o ano. Tocar no ano abre a lista de anos, para datas distantes. */
export function MonthPicker({ value, onSelect, min, max, style }: MonthPickerProps) {
  const currentMonth = monthOf(useToday());
  const [year, setYear] = useState(() => Number(clamp(value || currentMonth, min, max).slice(0, 4)));
  const [shown, setShown] = useState(value);
  const [choosingYear, setChoosingYear] = useState(false);
  // O valor pode mudar por fora (setas do período, "Limpar").
  if (value !== shown) {
    setShown(value);
    if (value) setYear(Number(value.slice(0, 4)));
  }
  const firstYear = min ? Number(min.slice(0, 4)) : FIRST_YEAR;
  const lastYear = max ? Number(max.slice(0, 4)) : LAST_YEAR;
  const page = year - (year % YEARS_PER_PAGE);

  const options = choosingYear
    ? Array.from({ length: YEARS_PER_PAGE }, (_, index) => {
        const option = page + index;
        return {
          key: String(option),
          text: String(option),
          label: String(option),
          selected: option === Number(value?.slice(0, 4)),
          disabled: option < firstYear || option > lastYear,
          onPress: () => {
            setYear(option);
            setChoosingYear(false);
          },
        };
      })
    : MONTHS.map((name, index) => {
        const month = addMonths(`${year}-01`, index);
        return {
          key: month,
          text: capitalize(name),
          label: monthLabel(month),
          selected: month === value,
          disabled: !isWithin(month, min, max),
          onPress: () => onSelect(month),
        };
      });
  const move = (direction: 1 | -1) =>
    setYear(clampYear(year + direction * (choosingYear ? YEARS_PER_PAGE : 1), firstYear, lastYear));

  return (
    <View style={style}>
      <View style={styles.header}>
        <IconButton
          icon="angle-left"
          label={choosingYear ? 'Anos anteriores' : 'Ano anterior'}
          iconSize={16}
          disabled={(choosingYear ? page : year) <= firstYear}
          onPress={() => move(-1)}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={choosingYear ? `${page} a ${page + YEARS_PER_PAGE - 1}` : String(year)}
          accessibilityHint={choosingYear ? 'Voltar aos meses' : 'Escolher ano'}
          accessibilityLiveRegion="polite"
          hitSlop={{ left: space.lg, right: space.lg }}
          onPress={() => setChoosingYear(!choosingYear)}
          style={({ pressed }) => [styles.title, pressed && { backgroundColor: colors.pressed }]}
        >
          <Text>{choosingYear ? `${page} – ${page + YEARS_PER_PAGE - 1}` : year}</Text>
          <Icon name={choosingYear ? 'angle-up' : 'angle-down'} size={14} color={colors.muted} />
        </Pressable>
        <IconButton
          icon="angle-right"
          label={choosingYear ? 'Próximos anos' : 'Próximo ano'}
          iconSize={16}
          disabled={(choosingYear ? page + YEARS_PER_PAGE - 1 : year) >= lastYear}
          onPress={() => move(1)}
        />
      </View>
      <View style={styles.options}>
        {options.map((option) => (
          <View key={option.key} style={styles.optionCell}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={option.label}
              accessibilityState={{ selected: option.selected, disabled: option.disabled }}
              disabled={option.disabled}
              onPress={() => {
                haptics.selection();
                option.onPress();
              }}
              style={({ pressed }) => [
                styles.option,
                option.selected && { backgroundColor: colors.neutral },
                pressed && { backgroundColor: colors.neutralPressed },
                option.disabled && styles.disabled,
              ]}
            >
              <Text tone={option.selected ? 'default' : 'primary'} numberOfLines={1}>
                {option.text}
              </Text>
            </Pressable>
          </View>
        ))}
      </View>
    </View>
  );
}

const clampYear = (year: number, first: number, last: number) => Math.max(first, Math.min(last, year));

export interface PeriodNavProps {
  /** Período à vista (ex.: "20/12 – 26/12/2026"). */
  label: string;
  onPrevious: () => void;
  onNext: () => void;
  /** Abre a escolha do período. Sem isso, o texto não é um botão. */
  onPress?: () => void;
  previousLabel?: string;
  nextLabel?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Período à vista entre as setas de anterior e próximo. */
export function PeriodNav({
  label,
  onPrevious,
  onNext,
  onPress,
  previousLabel = 'Anterior',
  nextLabel = 'Próximo',
  disabled,
  style,
}: PeriodNavProps) {
  return (
    <View style={[styles.period, style]}>
      <IconButton
        icon="angle-left"
        label={previousLabel}
        iconSize={16}
        disabled={disabled}
        onPress={onPrevious}
      />
      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint="Escolher período"
          accessibilityLiveRegion="polite"
          accessibilityState={{ disabled: !!disabled }}
          disabled={disabled}
          onPress={onPress}
          style={({ pressed }) => [
            styles.title,
            styles.periodLabel,
            pressed && { backgroundColor: colors.pressed },
            disabled && styles.disabled,
          ]}
        >
          <Text numberOfLines={1} style={styles.shrink}>
            {label}
          </Text>
          <Icon name="angle-down" size={14} color={colors.muted} />
        </Pressable>
      ) : (
        <Text
          align="center"
          numberOfLines={1}
          accessibilityLiveRegion="polite"
          style={[styles.periodLabel, styles.shrink]}
        >
          {label}
        </Text>
      )}
      <IconButton icon="angle-right" label={nextLabel} iconSize={16} disabled={disabled} onPress={onNext} />
    </View>
  );
}

const WEEKDAY_HEIGHT = 24;
const CIRCLE = 32;

const styles = StyleSheet.create({
  root: { width: '100%' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: sizes.touch,
  },
  arrows: { flexDirection: 'row', gap: space.xs },
  title: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    minHeight: sizes.touch,
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
  },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, minHeight: WEEKDAY_HEIGHT, paddingVertical: space.xs },
  day: { flex: 1, minHeight: sizes.touch, alignItems: 'center', justifyContent: 'center' },
  circle: {
    width: CIRCLE,
    height: CIRCLE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  disabled: { opacity: 0.5 },
  count: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.control,
    backgroundColor: colors.background,
  },
  // Mais para fora, para não cobrir o número do dia.
  countWide: { right: -12 },
  marks: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 14, marginTop: 2, marginBottom: 2 },
  mark: { width: 6, height: 6, borderRadius: 3 },
  markDim: { opacity: 0.4 },
  options: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.sm, paddingTop: space.sm },
  optionCell: { width: '33.33%', paddingHorizontal: space.xs / 2 },
  option: {
    minHeight: sizes.touch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  period: { flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: '100%' },
  periodLabel: { minWidth: 160 },
  shrink: { flexShrink: 1 },
});
