import { useRef, type ComponentRef } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { ACTIVITY_STATUS_LABEL, ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import { useBottomSpace } from '@/components/BottomSpace';
import { Menu, spokenActions, visibleActions } from '@/components/Menu';
import { RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { useMinute } from '@/features/notificacoes/useMinute';
import { weekdayLabel } from '@/lib/calendar';
import { plural, splitDateTime } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { useRefresh } from '@/lib/lists';
import { activityColors, colors, fonts, hairline, radius, size, space, wash } from '@/theme';
import { isTimed, timeLabel } from '../rules';
import type { Activity } from '../types';
import type { ActivityMenu } from '../useActivityActions';
import { clockAt, layoutDay } from './rules';

/** Um minuto por ponto: 60 por hora, como no web. */
const HOUR = 60;
export const GUTTER = 52;
/** Folga à direita das colunas. */
export const EDGE = space.sm;
/** Altura do nome da hora, com folga para a letra maior: numa linha sem altura, o iPhone não desenha o texto. */
const LABEL = 24;
const ALL_DAY_MAX = 4;
/**
 * Atividades que começam na mesma hora. Na semana inteira, a coluna de cada dia é estreita: cabem duas lado a lado ou uma, com a
 * quantidade das outras ao lado.
 */
const WEEK = { most: 2, crowded: 1 };
const COUNT_WIDTH = 24;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

export interface TimelineDay {
  day: string;
  items: Activity[];
}

/**
 * As 24 horas de um dia ou, no iPad, dos sete dias da semana, lado a lado. Em cima, preso, o que não tem horário. Abre no
 * horário atual ou na primeira atividade.
 */
export function Timeline({
  days,
  today,
  onOpen,
  menuOf,
  onMore,
  onCreate,
  onRefresh,
}: {
  days: TimelineDay[];
  today: string;
  onOpen: (activity: Activity) => void;
  menuOf: ActivityMenu;
  /** Lista do dia, com o que não coube. */
  onMore: (day: string) => void;
  /** Toque longo num horário vazio; sem isso, a grade não responde. */
  onCreate?: (day: string, time: string) => void;
  onRefresh: () => Promise<unknown>;
}) {
  const bottom = useBottomSpace();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const placed = useRef(false);
  /** Largura das sete colunas, para saber em qual delas o dedo está. */
  const width = useRef(0);
  const minute = useMinute();
  const refresh = useRefresh(onRefresh);
  const week = days.length > 1;
  const columns = days.map(({ day, items }) => ({
    day,
    allDay: items.filter((item) => !isTimed(item)),
    ...(week ? layoutDay(items, WEEK.most, WEEK.crowded) : layoutDay(items)),
  }));
  const [hours, minutes] = splitDateTime(new Date(minute).toISOString()).time.split(':').map(Number);
  const now = hours * HOUR + minutes;
  const starts = columns.flatMap(({ slots }) => slots.map(({ start }) => start));
  const first = starts.length ? Math.min(...starts) : 9 * HOUR;
  const focus = days.some(({ day }) => day === today) ? now : first;
  const common = { onOpen, menuOf };
  return (
    <View style={styles.fill}>
      {columns.some(({ allDay }) => allDay.length > 0) && (
        <View style={styles.allDay}>
          <Text variant="small" tone="muted" style={styles.gutterText} maxFontSizeMultiplier={1.2}>
            Dia todo
          </Text>
          {columns.map(({ day, allDay }) => (
            <View key={day} style={[styles.chips, week && styles.stack]}>
              {allDay.slice(0, ALL_DAY_MAX).map((item) => (
                <Slot
                  key={item.id}
                  item={item}
                  day={week ? day : undefined}
                  {...common}
                  style={week ? styles.stacked : styles.chip}
                />
              ))}
              {allDay.length > ALL_DAY_MAX && (
                <More
                  count={allDay.length - ALL_DAY_MAX}
                  short={week}
                  onPress={() => onMore(day)}
                  style={styles.more}
                />
              )}
            </View>
          ))}
          <RowLine inset={0} />
        </View>
      )}
      <ScrollView
        ref={scroll}
        testID="day-hours"
        style={styles.fill}
        contentContainerStyle={{ paddingBottom: bottom }}
        scrollIndicatorInsets={{ bottom }}
        refreshControl={<RefreshControl {...refresh} tintColor={colors.muted} />}
        onLayout={({ nativeEvent: { layout } }) => {
          if (placed.current) return;
          placed.current = true;
          scroll.current?.scrollTo({ y: Math.max(0, focus - (layout.height - bottom) / 2), animated: false });
        }}
      >
        <Pressable
          testID="day-grid"
          accessible={false}
          disabled={!onCreate}
          onLongPress={({ nativeEvent }) => {
            haptics.tap();
            const column = week
              ? Math.floor(((nativeEvent.locationX - GUTTER) / width.current) * days.length)
              : 0;
            onCreate?.(
              days[Math.max(0, Math.min(days.length - 1, column))].day,
              clockAt(nativeEvent.locationY),
            );
          }}
          style={styles.grid}
        >
          {HOURS.map((hour) => (
            <View key={hour} pointerEvents="none" style={[styles.hour, { top: hour * HOUR - LABEL / 2 }]}>
              <Text variant="small" tone="muted" style={styles.hourText} maxFontSizeMultiplier={1.2}>
                {hour ? `${String(hour).padStart(2, '0')}:00` : ''}
              </Text>
              <View style={styles.line} />
            </View>
          ))}
          <View
            testID="day-lanes"
            pointerEvents="box-none"
            style={styles.lanes}
            onLayout={({ nativeEvent }) => {
              width.current = nativeEvent.layout.width;
            }}
          >
            {columns.map(({ day, slots, hidden }) => (
              <View key={day} pointerEvents="box-none" style={[styles.lane, week && styles.divided]}>
                {slots.map(({ activity, start, end, column, columns: total }) => (
                  <Slot
                    key={activity.id}
                    item={activity}
                    day={week ? day : undefined}
                    {...common}
                    height={end - start - 2}
                    style={[
                      styles.slot,
                      week &&
                        hidden.some(({ hour }) => hour === Math.floor(start / HOUR)) &&
                        styles.besideCount,
                      {
                        top: start,
                        height: end - start - 2,
                        left: `${(column / total) * 100}%`,
                        width: `${100 / total}%`,
                      },
                    ]}
                  />
                ))}
                {hidden.map(({ hour, count }) => (
                  <More
                    key={hour}
                    count={count}
                    short={week}
                    onPress={() => onMore(day)}
                    style={
                      week
                        ? [styles.hourCount, { top: hour * HOUR }]
                        : [styles.hourMore, { top: (hour + 1) * HOUR - 24 }]
                    }
                  />
                ))}
                {day === today && (
                  <View pointerEvents="none" style={[styles.now, { top: now }]}>
                    <View style={styles.nowDot} />
                  </View>
                )}
              </View>
            ))}
          </View>
        </Pressable>
      </ScrollView>
    </View>
  );
}

/** Atividade na grade: fundo claro na cor do tipo; encerrada, riscada em cinza. */
function Slot({
  item,
  day,
  height,
  onOpen,
  menuOf,
  style,
}: {
  item: Activity;
  /** Dia da coluna, para a leitura em voz alta: na semana inteira, só a posição na tela o diria. */
  day?: string;
  /** Altura na grade das horas; sem ela, é uma linha do "Dia todo". */
  height?: number;
  onOpen: (activity: Activity) => void;
  menuOf: ActivityMenu;
  style: React.ComponentProps<typeof View>['style'];
}) {
  const closed = item.status !== 'OPEN';
  const time = timeLabel(item);
  const roomy = (height ?? 0) >= 44;
  const menu = menuOf(item);
  const block = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        `${ACTIVITY_TYPE_LABEL[item.type]}: ${item.title}`,
        day && weekdayLabel(day),
        time,
        item.matter?.title,
        closed && ACTIVITY_STATUS_LABEL[item.status].toLowerCase(),
        item.overdue && 'atrasada',
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityActions={spokenActions(menu)}
      onAccessibilityAction={({ nativeEvent: { actionName } }) =>
        visibleActions(menu)
          .find(({ label }) => label === actionName)
          ?.onPress()
      }
      onPress={() => onOpen(item)}
      style={({ pressed }) => [
        styles.block,
        height === undefined && styles.single,
        { backgroundColor: wash(activityColors[item.type], pressed) },
      ]}
    >
      <Text
        variant="small"
        tone={closed ? 'muted' : 'default'}
        numberOfLines={roomy ? 2 : 1}
        maxFontSizeMultiplier={1.2}
        style={closed && styles.struck}
      >
        {time && !roomy ? `${time.slice(0, 5)} ` : ''}
        <Text
          variant="small"
          tone={closed ? 'muted' : 'default'}
          maxFontSizeMultiplier={1.2}
          style={styles.name}
        >
          {item.title}
        </Text>
      </Text>
      {roomy && (
        <Text variant="small" tone="muted" numberOfLines={1} maxFontSizeMultiplier={1.2}>
          {[time, item.matter?.title].filter(Boolean).join(' · ')}
        </Text>
      )}
    </Pressable>
  );
  return (
    <View style={style}>
      <Menu menu={menu} trigger="hold" style={styles.opaque}>
        {block}
      </Menu>
    </View>
  );
}

function More({
  count,
  short,
  onPress,
  style,
}: {
  count: number;
  /** Só o número, numa coluna estreita. */
  short?: boolean;
  onPress: () => void;
  style: React.ComponentProps<typeof View>['style'];
}) {
  const text = plural(count, 'atividade', 'atividades');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Ver mais ${text}`}
      hitSlop={{ top: 8, bottom: 8 }}
      onPress={onPress}
      style={style}
    >
      <Text variant="small" tone="primary" maxFontSizeMultiplier={1.2}>
        {short ? `+${count}` : `+ ${text}`}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  allDay: {
    flexDirection: 'row',
    paddingVertical: space.sm,
    paddingRight: EDGE,
  },
  gutterText: { width: GUTTER, paddingHorizontal: space.sm, textAlign: 'center' },
  chips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  stack: { flexDirection: 'column', flexWrap: 'nowrap', minWidth: 0, paddingHorizontal: 1 },
  stacked: { minHeight: size.touch - 14 },
  chip: { flexGrow: 1, flexBasis: '45%', minWidth: 0, minHeight: size.touch - 14 },
  more: { width: '100%', paddingHorizontal: space.sm, paddingVertical: 2 },
  grid: { height: 24 * HOUR },
  hour: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    height: LABEL,
  },
  hourText: { width: GUTTER, paddingRight: space.sm, textAlign: 'right' },
  line: { flex: 1, height: hairline, backgroundColor: colors.border },
  lanes: { position: 'absolute', top: 0, bottom: 0, left: GUTTER, right: EDGE, flexDirection: 'row' },
  lane: { flex: 1 },
  divided: { borderLeftWidth: hairline, borderLeftColor: colors.border },
  slot: { position: 'absolute', paddingHorizontal: 1, paddingTop: 1 },
  // O tom do tipo é translúcido: sem o fundo branco, a linha da hora riscaria o texto, como nas encerradas.
  opaque: { flex: 1, borderRadius: radius.control, backgroundColor: colors.background },
  block: {
    flex: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.control,
    overflow: 'hidden',
  },
  single: { justifyContent: 'center' },
  name: fonts.medium,
  struck: { textDecorationLine: 'line-through' },
  besideCount: { paddingRight: COUNT_WIDTH + 1 },
  hourCount: {
    position: 'absolute',
    right: 0,
    width: COUNT_WIDTH,
    height: HOUR,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hourMore: {
    position: 'absolute',
    right: space.xs,
    paddingHorizontal: space.xs,
    borderRadius: radius.badge,
    backgroundColor: colors.background,
  },
  now: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: colors.text },
  nowDot: {
    position: 'absolute',
    top: -3,
    left: -4,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.text,
  },
});
