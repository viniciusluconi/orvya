import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { alpha, colors, fonts, gradient, radius, space } from '@/theme';
import { motion } from '@/theme/motion';
import { BottomSpace } from './BottomSpace';
import { Glass } from './Glass';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

const HEIGHT = 62;
const INSET = 4;

/** Distância do fim da tela: perto da barra de início do iPhone, sem encostar nela. */
const useTabBarBottom = () => Math.max(useSafeAreaInsets().bottom - 10, space.md);

const HideContext = createContext<(hidden: boolean) => void>(() => undefined);
const HiddenContext = createContext(false);

/** Diz às telas quanto espaço a barra ocupa e deixa que uma delas a esconda. */
export function TabBarSpace({
  hidden: absent,
  children,
}: {
  /** A barra não existe nesta janela: o menu fixo faz o papel dela. */
  hidden?: boolean;
  children: ReactNode;
}) {
  const [covered, setHidden] = useState(false);
  const hidden = !!absent || covered;
  const total = useTabBarBottom() + HEIGHT;
  return (
    <HideContext value={setHidden}>
      <HiddenContext value={hidden}>
        <BottomSpace value={hidden ? null : total}>{children}</BottomSpace>
      </HiddenContext>
    </HideContext>
  );
}

/** Tira a barra de abas da frente enquanto a tela mostra a própria barra no lugar (seleção de vários itens). */
export function useHiddenTabBar(hidden: boolean) {
  const hide = use(HideContext);
  useEffect(() => {
    if (!hidden) return;
    hide(true);
    return () => hide(false);
  }, [hidden, hide]);
}

export interface TabBarItem {
  /** Nome da rota da aba. */
  name: string;
  label: string;
  icon: IconName;
  badge?: string;
  /** A tela da aba é em blocos, com o fundo cinza bem claro. */
  grouped?: boolean;
  /** O que o VoiceOver diz, com a posição. */
  spoken: string;
}

/**
 * Barra de abas de vidro, solta sobre o conteúdo. Os ícones são os do cabeçalho, no mesmo tamanho e na mesma cor: quem diz a
 * aba atual é a marca que desliza até ela e o nome mais forte.
 */
export function TabBar({
  state,
  emitter,
  navigateToTab,
  items,
}: Pick<BottomTabBarProps, 'state' | 'emitter' | 'navigateToTab'> & { items: TabBarItem[] }) {
  const bottom = useTabBarBottom();
  const covered = use(HiddenContext);
  const typing = useKeyboardState((keyboard) => keyboard.isVisible);
  const hidden = covered || typing;
  const [width, setWidth] = useState(0);
  const step = width ? (width - INSET * 2) / items.length : 0;
  const current = state.routes[state.index].name;
  const index = items.findIndex((item) => item.name === current);

  const offset = useSharedValue(-1);
  useEffect(() => {
    if (!step || index < 0) return;
    // A marca nasce na aba atual; só desliza quando a pessoa troca.
    offset.set(offset.get() < 0 ? index * step : withSpring(index * step, motion.slide));
  }, [index, step, offset]);
  const away = useSharedValue(0);
  useEffect(() => {
    away.set(withSpring(hidden ? 1 : 0, motion.slide));
  }, [hidden, away]);

  const mark = useAnimatedStyle(() => ({ transform: [{ translateX: Math.max(0, offset.get()) }] }));
  const bar = useAnimatedStyle(() => ({
    transform: [{ translateY: away.get() * (HEIGHT + bottom + space.md) }],
  }));
  const routes = useMemo(() => new Map(state.routes.map((route) => [route.name, route])), [state.routes]);
  const backdrop = items[index]?.grouped ? colors.grouped : colors.background;

  return (
    <Animated.View
      pointerEvents={hidden ? 'none' : 'box-none'}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={[styles.host, { paddingBottom: bottom }, bar]}
    >
      {/* O conteúdo clareia ao passar por trás da barra, para os nomes das abas continuarem legíveis. */}
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, gradient('to bottom', alpha(backdrop, 0), alpha(backdrop, 0.92))]}
      />
      <Glass
        accessibilityRole="tablist"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={styles.bar}
      >
        {step > 0 && index >= 0 && <Animated.View style={[styles.mark, { width: step }, mark]} />}
        {items.map((item) => {
          const route = routes.get(item.name);
          if (!route) return null;
          const focused = item.name === current;
          return (
            <TabButton
              key={item.name}
              item={item}
              focused={focused}
              onPress={() => {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) navigateToTab(route.key);
              }}
            />
          );
        })}
      </Glass>
    </Animated.View>
  );
}

function TabButton({ item, focused, onPress }: { item: TabBarItem; focused: boolean; onPress: () => void }) {
  const lift = useSharedValue(focused ? 1 : 0);
  useEffect(() => {
    lift.set(withSpring(focused ? 1 : 0, motion.slide));
  }, [focused, lift]);
  const icon = useAnimatedStyle(() => ({ transform: [{ scale: 1 + lift.get() * 0.06 }] }));
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={item.spoken}
      accessibilityState={{ selected: focused }}
      onPress={onPress}
      style={styles.tab}
    >
      <Animated.View style={icon}>
        <Icon name={item.icon} size="button" />
        {!!item.badge && (
          <View style={styles.badge}>
            <Text variant="tiny" tone="inverse" maxFontSizeMultiplier={1}>
              {item.badge}
            </Text>
          </View>
        )}
      </Animated.View>
      <Text
        variant="tiny"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        maxFontSizeMultiplier={1}
        style={[styles.label, focused && styles.current]}
      >
        {item.label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingTop: space.md,
    paddingHorizontal: space.lg,
  },
  bar: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 440,
    height: HEIGHT,
    padding: INSET,
    borderRadius: HEIGHT / 2,
  },
  mark: {
    position: 'absolute',
    top: INSET,
    bottom: INSET,
    left: INSET,
    borderRadius: radius.pill,
    backgroundColor: colors.glassMark,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: 2 },
  label: { color: colors.action },
  current: fonts.semibold,
  badge: {
    position: 'absolute',
    top: -5,
    left: 14,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: colors.danger,
  },
});
