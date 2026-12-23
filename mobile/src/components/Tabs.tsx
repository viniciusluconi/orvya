import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { haptics } from '@/lib/haptics';
import { alpha, colors, hairline, pillShadow, radius, space } from '@/theme';
import { motion } from '@/theme/motion';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export interface TabItem<T extends string = string> {
  value: T;
  label: string;
  icon?: IconName;
  /** Quantidade ao lado do nome; zero não aparece. */
  count?: number;
  /** O que o ícone diz além do nome, lido depois dele pelo VoiceOver. */
  description?: string;
}

/** Abas com o traço azul do web, numa barra que rola para os lados e mantém a aba atual à vista. */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  onReselect,
  onLongPress,
  trailing,
  style,
}: {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Toque na aba já aberta. */
  onReselect?: (value: T) => void;
  onLongPress?: (value: T) => void;
  /** Botão fixo no fim da barra. */
  trailing?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const line = useSharedValue({ x: 0, width: 0 });
  const [positions, setPositions] = useState<Partial<Record<string, { x: number; width: number }>>>({});
  const [viewport, setViewport] = useState(0);
  const current = positions[value];
  useEffect(() => {
    if (current && viewport)
      scroll.current?.scrollTo({
        x: Math.max(0, current.x - (viewport - current.width) / 2),
        animated: true,
      });
  }, [current, viewport]);
  const drawn = useRef(false);
  useEffect(() => {
    if (!current) return;
    // O traço nasce na aba atual; só desliza quando a pessoa troca.
    line.set(drawn.current ? withSpring(current, motion.slide) : current);
    drawn.current = true;
  }, [current, line]);
  const underline = useAnimatedStyle(() => ({
    width: Math.max(0, line.get().width - 4),
    transform: [{ translateX: line.get().x + 2 }],
  }));
  return (
    <View style={[styles.bar, style]} accessibilityRole="tablist">
      <ScrollView
        ref={scroll}
        horizontal
        showsHorizontalScrollIndicator={false}
        onLayout={(event) => setViewport(event.nativeEvent.layout.width)}
        contentContainerStyle={styles.tabs}
      >
        {items.map((item) => {
          const active = item.value === value;
          return (
            <Pressable
              key={item.value}
              accessibilityRole="tab"
              accessibilityLabel={[item.label, item.description, item.count].filter(Boolean).join(', ')}
              accessibilityState={{ selected: active }}
              onLayout={(event) => {
                const { x, width } = event.nativeEvent.layout;
                setPositions((all) =>
                  all[item.value]?.x === x && all[item.value]?.width === width
                    ? all
                    : { ...all, [item.value]: { x, width } },
                );
              }}
              onPress={() => {
                const act = active ? onReselect : onChange;
                if (!act) return;
                haptics.selection();
                act(item.value);
              }}
              onLongPress={onLongPress && (() => onLongPress(item.value))}
              style={styles.tab}
            >
              {item.icon && <Icon name={item.icon} size={14} color={colors.muted} strokeWidth={1.5} />}
              <Text variant="medium" tone={active ? 'default' : 'muted'}>
                {item.label}
              </Text>
              {!!item.count && (
                <View
                  style={[
                    styles.count,
                    { backgroundColor: active ? colors.tabCountActive : colors.tabCount },
                  ]}
                >
                  <Text variant="tiny" maxFontSizeMultiplier={1.1}>
                    {item.count.toLocaleString('pt-BR')}
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
        <Animated.View pointerEvents="none" style={[styles.underline, underline]} />
      </ScrollView>
      {!!trailing && (
        <View style={styles.trailing}>
          <View pointerEvents="none" style={styles.trailingFade} />
          {trailing}
        </View>
      )}
    </View>
  );
}

/** Escolha entre poucas opções numa pílula cinza, com a opção atual em branco. */
export function Segmented<T extends string>({
  items,
  value,
  onChange,
  accessibilityLabel,
  style,
}: {
  items: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const [width, setWidth] = useState(0);
  const step = width ? (width - 8) / items.length : 0;
  const index = Math.max(
    0,
    items.findIndex((item) => item.value === value),
  );
  const offset = useSharedValue(0);
  const placed = useRef(false);
  useEffect(() => {
    if (!step) return;
    // A marca já nasce na opção atual; só desliza quando a pessoa troca.
    offset.set(placed.current ? withSpring(index * step, motion.slide) : index * step);
    placed.current = true;
  }, [index, step, offset]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.segmented, style]}
    >
      {step > 0 && <Animated.View style={[styles.thumb, { width: step }, thumb]} />}
      {items.map((item) => {
        const active = item.value === value;
        return (
          <Pressable
            key={item.value}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => {
              if (active) return;
              haptics.selection();
              onChange(item.value);
            }}
            style={styles.segment}
          >
            <Text
              variant="medium"
              tone={active ? 'default' : 'muted'}
              numberOfLines={1}
              // Em tela estreita o nome encolhe um pouco, em vez de sair cortado.
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              maxFontSizeMultiplier={1.2}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  tabs: { paddingHorizontal: space.sm - 2 },
  trailing: { paddingRight: space.sm },
  // O nome da aba que passa por trás do botão some aos poucos, em vez de ser cortado.
  trailingFade: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: -space.xxl,
    width: space.xxl,
    backgroundImage: `linear-gradient(to right, ${alpha(colors.background, 0)}, ${colors.background})`,
  },
  tab: { flexDirection: 'row', alignItems: 'center', gap: space.sm - 1, height: 44, paddingHorizontal: 10 },
  count: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
  },
  underline: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: 2,
    borderRadius: 2,
    backgroundColor: colors.primary,
  },
  segmented: {
    flexDirection: 'row',
    height: 40,
    padding: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.neutral,
  },
  thumb: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
    ...pillShadow,
  },
  segment: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.sm },
});
