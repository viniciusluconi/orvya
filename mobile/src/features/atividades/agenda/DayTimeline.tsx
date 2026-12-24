import { useRef, type ComponentRef } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { ACTIVITY_STATUS_LABEL, ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import { useBottomSpace } from '@/components/BottomSpace';
import { Menu, spokenActions, visibleActions } from '@/components/Menu';
import { RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { useMinute } from '@/features/notificacoes/useMinute';
import { plural, splitDateTime } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { useRefresh } from '@/lib/lists';
import { activityColors, alpha, colors, fonts, hairline, radius, size, space } from '@/theme';
import { isTimed, timeLabel } from '../rules';
import type { Activity } from '../types';
import type { ActivityMenu } from '../useActivityActions';
import { clockAt, layoutDay } from './rules';

/** Um minuto por ponto: 60 por hora, como no web. */
const HOUR = 60;
const GUTTER = 52;
/** Altura do nome da hora, com folga para a letra maior: numa linha sem altura, o iPhone não desenha o texto. */
const LABEL = 24;
const ALL_DAY_MAX = 4;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/**
 * Um dia da semana: em cima, preso, o que não tem horário; embaixo, as 24 horas. Abre no horário atual ou na primeira
 * atividade do dia.
 */
export function DayTimeline({
  items,
  isToday,
  onOpen,
  menuOf,
  onMore,
  onCreate,
  onRefresh,
}: {
  items: Activity[];
  isToday: boolean;
  onOpen: (activity: Activity) => void;
  menuOf: ActivityMenu;
  /** Lista do dia, com o que não coube. */
  onMore: () => void;
  /** Toque longo num horário vazio; sem isso, a grade não responde. */
  onCreate?: (time: string) => void;
  onRefresh: () => Promise<unknown>;
}) {
  const bottom = useBottomSpace();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const placed = useRef(false);
  const minute = useMinute();
  const refresh = useRefresh(onRefresh);
  const { slots, hidden } = layoutDay(items);
  const allDay = items.filter((item) => !isTimed(item));
  const [hours, minutes] = splitDateTime(new Date(minute).toISOString()).time.split(':').map(Number);
  const now = hours * HOUR + minutes;
  const focus = isToday ? now : (slots[0]?.start ?? 9 * HOUR);
  return (
    <View style={styles.fill}>
      {allDay.length > 0 && (
        <View style={styles.allDay}>
          <Text variant="small" tone="muted" style={styles.gutterText} maxFontSizeMultiplier={1.2}>
            Dia todo
          </Text>
          <View style={styles.chips}>
            {allDay.slice(0, ALL_DAY_MAX).map((item) => (
              <Slot key={item.id} item={item} onOpen={onOpen} menuOf={menuOf} style={styles.chip} />
            ))}
            {allDay.length > ALL_DAY_MAX && (
              <More count={allDay.length - ALL_DAY_MAX} onPress={onMore} style={styles.more} />
            )}
          </View>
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
            onCreate?.(clockAt(nativeEvent.locationY));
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
          <View pointerEvents="box-none" style={styles.lane}>
            {slots.map(({ activity, start, end, column, columns }) => (
              <Slot
                key={activity.id}
                item={activity}
                onOpen={onOpen}
                menuOf={menuOf}
                height={end - start - 2}
                style={[
                  styles.slot,
                  {
                    top: start,
                    height: end - start - 2,
                    left: `${(column / columns) * 100}%`,
                    width: `${100 / columns}%`,
                  },
                ]}
              />
            ))}
            {hidden.map(({ hour, count }) => (
              <More
                key={hour}
                count={count}
                onPress={onMore}
                style={[styles.hourMore, { top: (hour + 1) * HOUR - 24 }]}
              />
            ))}
          </View>
          {isToday && (
            <View pointerEvents="none" style={[styles.now, { top: now }]}>
              <View style={styles.nowDot} />
            </View>
          )}
        </Pressable>
      </ScrollView>
    </View>
  );
}

/** Atividade na grade: fundo claro na cor do tipo; encerrada, riscada em cinza. */
function Slot({
  item,
  height,
  onOpen,
  menuOf,
  style,
}: {
  item: Activity;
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
        { backgroundColor: alpha(activityColors[item.type], pressed ? 0.26 : 0.15) },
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
  onPress,
  style,
}: {
  count: number;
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
      <Text variant="small" tone="primary" maxFontSizeMultiplier={1.2}>{`+ ${text}`}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  allDay: {
    flexDirection: 'row',
    paddingVertical: space.sm,
    paddingRight: space.md,
  },
  gutterText: { width: GUTTER, paddingHorizontal: space.sm, textAlign: 'center' },
  chips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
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
  lane: { position: 'absolute', top: 0, bottom: 0, left: GUTTER, right: space.sm },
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
  hourMore: {
    position: 'absolute',
    right: space.xs,
    paddingHorizontal: space.xs,
    borderRadius: radius.badge,
    backgroundColor: colors.background,
  },
  now: { position: 'absolute', left: GUTTER, right: 0, height: 1, backgroundColor: colors.text },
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
