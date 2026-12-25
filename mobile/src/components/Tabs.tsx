import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { haptics } from '@/lib/haptics';
import { alpha, colors, column, gradient, layers, pillShadow, radius, size, space } from '@/theme';
import { motion } from '@/theme/motion';
import { Glass } from './Glass';
import { Fade } from './Screen';
import { useBackdrop } from './Surface';
import { Text } from './Text';

export interface TabItem<T extends string = string> {
  value: T;
  label: string;
  /** Quantidade ao lado do nome; zero não aparece. */
  count?: number;
  /** O que o nome não diz, lido depois dele pelo VoiceOver. */
  description?: string;
}

/**
 * As abas do web, só com o nome, a quantidade e o traço azul, dentro de uma cápsula de vidro como a dos botões do cabeçalho.
 * Rola para os lados e mantém a aba atual à vista.
 */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  onReselect,
  trailing,
  fixed,
  style,
}: {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Toque na aba já aberta. */
  onReselect?: (value: T) => void;
  /** Botão fixo no fim da barra. */
  trailing?: React.ReactNode;
  /** Presa no alto da tela, com o conteúdo rolando por baixo. */
  fixed?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const line = useSharedValue({ x: 0, width: 0 });
  const [positions, setPositions] = useState<Partial<Record<string, { x: number; width: number }>>>({});
  const [viewport, setViewport] = useState(0);
  const backdrop = useBackdrop();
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
    width: Math.max(0, line.get().width - TAB_INSET * 2),
    transform: [{ translateX: line.get().x + TAB_INSET }],
  }));
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, fixed && [styles.fixed, { backgroundColor: backdrop }], style]}
    >
      {fixed && <Fade edge="bottom" height={space.md} />}
      <Glass style={styles.glass}>
        <View style={styles.clip}>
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
                  style={styles.tab}
                >
                  <Text variant="medium" tone={active ? 'default' : 'muted'}>
                    {item.label}
                  </Text>
                  {!!item.count && (
                    <View style={[styles.count, active && styles.countActive]}>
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
          {/* A aba que passa da cápsula some aos poucos, em vez de ser cortada na curva dela. */}
          <View pointerEvents="none" style={[styles.edge, styles.start]} />
          <View pointerEvents="none" style={[styles.edge, styles.end]} />
        </View>
        {trailing}
      </Glass>
    </View>
  );
}

/** Escolha entre poucas opções numa pílula cinza, com a opção atual em destaque. */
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
  const step = width ? (width - 6) / items.length : 0;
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
            hitSlop={{ top: 2, bottom: 2 }}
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

/** Respiro de cada lado de uma aba; o traço azul fica entre eles. */
const TAB_INSET = 10;
const EDGE = 18;
/** Perto da cor do vidro nos dois temas. */
const EDGE_COLOR = layers.white[1];

const styles = StyleSheet.create({
  bar: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  fixed: { zIndex: 1, paddingTop: space.xs },
  glass: {
    ...column,
    // A coluna já conta o respiro das laterais, que aqui é da barra.
    maxWidth: size.content - space.lg * 2,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: size.touch,
    borderRadius: size.touch / 2,
  },
  clip: { flex: 1, overflow: 'hidden', borderRadius: size.touch / 2 },
  tabs: { paddingHorizontal: space.sm },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: size.touch,
    paddingHorizontal: TAB_INSET,
  },
  count: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: colors.neutral,
  },
  countActive: { backgroundColor: colors.neutralPressed },
  underline: {
    position: 'absolute',
    left: 0,
    bottom: 4,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: colors.link,
  },
  edge: { position: 'absolute', top: 0, bottom: 0, width: EDGE },
  start: {
    left: 0,
    ...gradient('to right', alpha(EDGE_COLOR, 0.9), alpha(EDGE_COLOR, 0)),
  },
  end: {
    right: 0,
    ...gradient('to right', alpha(EDGE_COLOR, 0), alpha(EDGE_COLOR, 0.9)),
  },
  segmented: {
    flexDirection: 'row',
    height: size.control,
    padding: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.neutral,
  },
  thumb: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.thumb,
    ...pillShadow,
  },
  segment: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.sm },
});
