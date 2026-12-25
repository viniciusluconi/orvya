import { useState } from 'react';
import {
  Keyboard,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { isValidISODate } from '@orvya/shared';
import { isClockTime } from '@orvya/ui/masks';
import {
  clamp,
  isCivilMonth,
  isWithin,
  monthLabel,
  monthOf,
  nextWeekday,
  weekdayLabel,
} from '@/lib/calendar';
import { addDaysIso, date as formatDate, splitDateTime, todayIso } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { size as sizes, space, typography } from '@/theme';
import { Button, ButtonRow, IconButton } from './Button';
import { MonthCalendar, MonthPicker, useToday } from './Calendar';
import { Field, FieldFrame, type FieldProps } from './Field';
import { Icon, type IconName } from './Icon';
import { Sheet } from './Sheet';
import { openSystemClock } from './systemClock';
import { Text } from './Text';

type FieldBase = Omit<FieldProps, 'children'> & {
  label: string;
  disabled?: boolean;
  placeholder?: string;
  /** Permite voltar a ficar sem valor. */
  clearable?: boolean;
  /** Nome lido em voz alta e título da folha, quando o rótulo sozinho não basta (ex.: "Até"). */
  accessibilityLabel?: string;
  testID?: string;
};

const MAX_FONT_SCALE = 1.4;
const useFontScale = () => Math.min(useWindowDimensions().fontScale, MAX_FONT_SCALE);

/**
 * Campo que abre uma folha de escolha. Difere do `PickerField` por aceitar um complemento em cinza ao lado do valor e por
 * deixar o X fora do botão, ao alcance do VoiceOver.
 */
function ChoiceField({
  label,
  accessibilityLabel = label,
  required,
  error,
  hint,
  extra,
  style,
  value,
  detail,
  placeholder,
  icon,
  disabled,
  open,
  onPress,
  onClear,
  testID,
}: Omit<FieldBase, 'clearable'> & {
  value: string | null;
  detail?: string;
  icon: IconName;
  open: boolean;
  onPress: () => void;
  onClear?: () => void;
}) {
  const lineHeight = typography.input.lineHeight * useFontScale();
  return (
    <Field label={label} required={required} error={error} hint={hint} extra={extra} style={style}>
      <FieldFrame invalid={!!error} disabled={disabled} focused={open}>
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={required ? `${accessibilityLabel}, obrigatório` : accessibilityLabel}
          accessibilityValue={{ text: value ? [value, detail].filter(Boolean).join(', ') : 'Vazio' }}
          accessibilityHint="Abre as opções"
          accessibilityState={{ disabled: !!disabled, expanded: open }}
          disabled={disabled}
          onPress={onPress}
          style={styles.trigger}
        >
          {/* O complemento que não cabe na linha passa para a de baixo, que fica escondida. */}
          <View style={[styles.value, { maxHeight: lineHeight }]}>
            <Text variant="input" tone={value ? 'default' : 'muted'} numberOfLines={1}>
              {value ?? placeholder ?? ' '}
            </Text>
            {!!value && !!detail && (
              <Text tone="muted" numberOfLines={1} style={styles.detail}>
                {detail}
              </Text>
            )}
          </View>
          {!onClear && <Icon name={icon} style={styles.icon} />}
        </Pressable>
        {onClear && (
          <IconButton icon="times" variant="plain" label={`Limpar ${accessibilityLabel}`} onPress={onClear} />
        )}
      </FieldFrame>
    </Field>
  );
}

export interface DateFieldProps extends FieldBase {
  /** Data pura ('AAAA-MM-DD'), sem hora nem fuso. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** Primeiro e último dia que podem ser escolhidos, inclusive. */
  min?: string | null;
  max?: string | null;
  /** `due`: "Hoje", "Amanhã" e "Próxima segunda" embaixo do calendário. */
  shortcuts?: 'due' | 'none';
  /** Dia da semana ao lado da data; dispensável em nascimento e documentos. */
  weekday?: boolean;
}

/** Data escolhida no calendário. O toque no dia já aplica e fecha. */
export function DateField({
  value,
  onChange,
  min,
  max,
  shortcuts = 'none',
  weekday = true,
  clearable,
  placeholder = 'Escolha a data',
  ...field
}: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState('');
  const selected = value && isValidISODate(value) ? value : null;
  const choose = (next: string | null) => {
    onChange(next);
    setOpen(false);
  };
  const clear = clearable && selected && !field.disabled ? () => choose(null) : undefined;
  return (
    <>
      <ChoiceField
        {...field}
        icon="calendar"
        value={selected && formatDate(selected)}
        detail={selected && weekday ? weekdayLabel(selected) : undefined}
        placeholder={placeholder}
        open={open}
        onClear={clear}
        onPress={() => {
          Keyboard.dismiss();
          setMonth(monthOf(clamp(selected ?? todayIso(), min, max)));
          setOpen(true);
        }}
      />
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={field.accessibilityLabel ?? field.label}
        action={clear && <ClearButton onPress={clear} />}
      >
        <View style={styles.calendar}>
          {!!month && (
            <MonthCalendar
              value={selected}
              month={month}
              onMonthChange={setMonth}
              onSelect={choose}
              min={min}
              max={max}
            />
          )}
          {shortcuts === 'due' && <DueShortcuts min={min} max={max} onSelect={choose} />}
        </View>
      </Sheet>
    </>
  );
}

function DueShortcuts({
  min,
  max,
  onSelect,
}: Pick<DateFieldProps, 'min' | 'max'> & { onSelect: (iso: string) => void }) {
  const today = useToday();
  const options = [
    { title: 'Hoje', iso: today },
    { title: 'Amanhã', iso: addDaysIso(today, 1) },
    { title: 'Próxima segunda', iso: nextWeekday(today, 1) },
  ];
  return (
    <ButtonRow style={styles.shortcuts}>
      {options.map(({ title, iso }) => (
        <Button
          key={title}
          title={title}
          variant="neutral"
          size="sm"
          disabled={!isWithin(iso, min, max)}
          onPress={() => {
            haptics.selection();
            onSelect(iso);
          }}
        />
      ))}
    </ButtonRow>
  );
}

const ClearButton = ({ onPress }: { onPress: () => void }) => (
  <Button title="Limpar" variant="neutral" size="sm" onPress={onPress} />
);

// A roda recebe e devolve instantes. Lida e escrita em UTC, a hora é a mesma em qualquer fuso e sem horário de verão.
const WHEEL_ZONE = 'UTC';
const toWheel = (clock: string) => new Date(`2000-01-01T${clock}:00.000Z`);
const fromWheel = (value: Date) => value.toISOString().slice(11, 16);

/** Para começar a roda perto do agora: a próxima hora cheia, no fuso do escritório. */
const nextFullHour = () => {
  const hour = Number(splitDateTime(new Date().toISOString()).time.slice(0, 2));
  return `${String((hour + 1) % 24).padStart(2, '0')}:00`;
};

export interface TimeFieldProps extends FieldBase {
  /** Horário de relógio ('HH:mm'), sem fuso. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** Passo dos minutos. Um valor fora do passo abre a roda de 1 em 1, para não ser alterado sem querer. */
  minuteInterval?: 1 | 5 | 10 | 15 | 30;
  /** Onde a roda começa quando não há valor; sem isso, na próxima hora cheia. */
  startAt?: string;
}

/** Horário escolhido na roda do iPhone, que só vale depois de "Aplicar", ou no relógio do Android. */
export function TimeField({
  value,
  onChange,
  minuteInterval = 1,
  startAt,
  clearable,
  placeholder = '00:00',
  ...field
}: TimeFieldProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('00:00');
  const [interval, setInterval] = useState(minuteInterval);
  const selected = value && isClockTime(value) ? value : null;
  const choose = (next: string | null) => {
    onChange(next);
    setOpen(false);
  };
  const clear = clearable && selected && !field.disabled ? () => choose(null) : undefined;
  return (
    <>
      <ChoiceField
        {...field}
        icon="clock"
        value={selected}
        placeholder={placeholder}
        open={open}
        onClear={clear}
        onPress={() => {
          Keyboard.dismiss();
          const start = selected ?? (startAt && isClockTime(startAt) ? startAt : nextFullHour());
          if (openSystemClock) {
            openSystemClock({
              value: toWheel(start),
              zone: WHEEL_ZONE,
              onChoose: (at) => choose(fromWheel(at)),
            });
            return;
          }
          setDraft(start);
          setInterval(Number(start.slice(3)) % minuteInterval ? 1 : minuteInterval);
          setOpen(true);
        }}
      />
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={field.accessibilityLabel ?? field.label}
        action={clear && <ClearButton onPress={clear} />}
        footer={
          <Button
            title="Aplicar"
            size="lg"
            style={styles.apply}
            onPress={() => {
              haptics.selection();
              choose(draft);
            }}
          />
        }
      >
        <View style={styles.wheel}>
          <DateTimePicker
            testID="time-wheel"
            mode="time"
            display="spinner"
            locale="pt-BR"
            timeZoneName={WHEEL_ZONE}
            minuteInterval={interval}
            value={toWheel(draft)}
            onValueChange={(_event, next) => setDraft(fromWheel(next))}
          />
        </View>
      </Sheet>
    </>
  );
}

export interface DateRange {
  from: string | null;
  to: string | null;
}

export interface DateRangeFieldProps extends Omit<FieldProps, 'children' | 'extra'>, DateRange {
  label: string;
  onChange: (range: DateRange) => void;
  min?: string | null;
  max?: string | null;
  disabled?: boolean;
}

/** Período dos filtros: "De" e "Até", cada um opcional. */
export function DateRangeField({
  label,
  from,
  to,
  onChange,
  min,
  max,
  disabled,
  ...field
}: DateRangeFieldProps) {
  const minWidth = 140 * useFontScale();
  const cell: StyleProp<ViewStyle> = [styles.rangeCell, { minWidth }];
  return (
    <Field
      {...field}
      label={label}
      extra={
        (from || to) &&
        !disabled && (
          <Button
            title="Limpar"
            accessibilityLabel={`Limpar ${label}`}
            variant="neutral"
            size="sm"
            // Mais alto que o rótulo, o botão entra no respiro da linha, que não muda de altura.
            style={styles.clear}
            onPress={() => onChange({ from: null, to: null })}
          />
        )
      }
    >
      <View style={styles.range}>
        <DateField
          label="De"
          accessibilityLabel={`${label}, de`}
          placeholder="Início"
          value={from}
          // Um início depois do fim começa um período novo.
          onChange={(next) => onChange({ from: next, to: next && to && to < next ? null : to })}
          min={min}
          max={max}
          disabled={disabled}
          style={cell}
        />
        <DateField
          label="Até"
          accessibilityLabel={`${label}, até`}
          placeholder="Fim"
          value={to}
          onChange={(next) => onChange({ from, to: next })}
          min={from ?? min}
          max={max}
          disabled={disabled}
          style={cell}
        />
      </View>
    </Field>
  );
}

export interface MonthFieldProps extends FieldBase {
  /** Mês ('AAAA-MM'). */
  value: string | null;
  onChange: (value: string | null) => void;
  /** Primeiro e último mês que podem ser escolhidos, inclusive. */
  min?: string | null;
  max?: string | null;
}

/** Mês e ano. O toque no mês já aplica e fecha. */
export function MonthField({
  value,
  onChange,
  min,
  max,
  clearable,
  placeholder = 'Escolha o mês',
  ...field
}: MonthFieldProps) {
  const [open, setOpen] = useState(false);
  const selected = value && isCivilMonth(value) ? value : null;
  const choose = (next: string | null) => {
    onChange(next);
    setOpen(false);
  };
  const clear = clearable && selected && !field.disabled ? () => choose(null) : undefined;
  return (
    <>
      <ChoiceField
        {...field}
        icon="calendar"
        value={selected && monthLabel(selected)}
        placeholder={placeholder}
        open={open}
        onClear={clear}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
      />
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={field.accessibilityLabel ?? field.label}
        action={clear && <ClearButton onPress={clear} />}
      >
        <View style={styles.calendar}>
          <MonthPicker value={selected} onSelect={choose} min={min} max={max} />
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: { flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: sizes.touch - 2 },
  value: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: space.sm,
    marginHorizontal: space.md,
    overflow: 'hidden',
  },
  // Na altura da linha do valor, que é maior.
  detail: { lineHeight: typography.input.lineHeight },
  icon: { marginRight: space.md },
  calendar: { width: '100%', maxWidth: 480, alignSelf: 'center', paddingHorizontal: space.lg },
  shortcuts: { paddingTop: space.md },
  wheel: { alignItems: 'center' },
  apply: { flex: 1 },
  range: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  rangeCell: { flex: 1 },
  clear: { marginVertical: -space.sm },
});
