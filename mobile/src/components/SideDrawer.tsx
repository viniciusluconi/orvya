import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { DRAWER_EDGE } from '@/lib/device';
import { haptics } from '@/lib/haptics';
import { useBackClose } from '@/lib/useBackClose';
import { colors, glassShadow, hairline, radius, size, WHITE_PAGES } from '@/theme';
import { motion } from '@/theme/motion';
import { OnSidebar } from './Surface';

interface DrawerControl {
  opened: boolean;
  open: () => void;
  close: () => void;
}

const DrawerContext = createContext<DrawerControl | null>(null);

/** Abre e fecha o menu lateral; `null` numa tela que não o tem. */
export const useSideDrawer = () => use(DrawerContext);

const SHARE = 0.82;

/**
 * Menu que entra pela esquerda e empurra a tela para a direita, como no ChatGPT do iPhone. Abre pelo botão ou puxando da
 * borda; fecha tocando na parte da tela que continua à vista ou arrastando de volta. Com `docked`, o menu já está fixo ao lado
 * da tela (`DockedMenu`), e aqui não resta nada para abrir.
 */
export function SideDrawer({
  menu,
  docked,
  children,
}: {
  menu: ReactNode;
  docked?: boolean;
  children: ReactNode;
}) {
  const window = useWindowDimensions();
  const width = Math.min(window.width * SHARE, size.sidebar);
  const [opened, setOpened] = useState(false);
  // O iPad girou com o menu aberto.
  if (docked && opened) setOpened(false);
  /** O menu é montado logo depois da tela, para a abertura já encontrá-lo pronto. */
  const [mounted, setMounted] = useState(false);
  const progress = useSharedValue(0);
  const start = useSharedValue(0);

  const show = useCallback(() => {
    Keyboard.dismiss();
    setMounted(true);
  }, []);
  const settle = useCallback(
    (next: boolean) => {
      if (next) show();
      setOpened(next);
    },
    [show],
  );
  const open = useCallback(() => settle(true), [settle]);
  const close = useCallback(() => settle(false), [settle]);
  useBackClose(opened, close);
  const used = useRef(false);
  useEffect(() => {
    if (used.current) haptics.tap();
    used.current = true;
    progress.set(withSpring(opened ? 1 : 0, motion.surface));
  }, [opened, progress]);
  useEffect(() => {
    const timer = setTimeout(() => setMounted(true), 1_000);
    return () => clearTimeout(timer);
  }, []);
  const control = useMemo(() => ({ opened, open, close }), [opened, open, close]);

  const pan = Gesture.Pan()
    .withTestId('menu-lateral')
    .enabled(!docked)
    .activeOffsetX(opened ? [-10, 1000] : [-1000, 10])
    .failOffsetY([-14, 14])
    .onStart(() => {
      start.set(progress.get());
      scheduleOnRN(show);
    })
    .onUpdate((event) => {
      progress.set(Math.min(1, Math.max(0, start.get() + event.translationX / width)));
    })
    .onEnd((event) => {
      const fast = Math.abs(event.velocityX) > 500;
      const next = fast ? event.velocityX > 0 : progress.get() > 0.5;
      // Solta de onde o dedo parou, com a velocidade dele, mesmo quando o menu volta para onde estava.
      progress.set(withSpring(next ? 1 : 0, { ...motion.surface, velocity: event.velocityX / width }));
      scheduleOnRN(settle, next);
    });
  // Fechado, só a borda escuta o arrasto: o resto da tela tem rolagens e linhas próprias.
  if (!opened) pan.hitSlop({ left: 0, width: DRAWER_EDGE });

  const drawer = useAnimatedStyle(() => ({
    transform: [{ translateX: interpolate(progress.get(), [0, 1], [-width, 0]) }],
  }));
  const screen = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.get() * width }],
    borderRadius: interpolate(progress.get(), [0, 1], [0, radius.sheet]),
  }));
  const dim = useAnimatedStyle(() => ({ opacity: progress.get() }));

  return (
    <DrawerContext value={docked ? null : control}>
      <GestureDetector gesture={pan}>
        <View style={styles.host} onAccessibilityEscape={opened ? close : undefined}>
          <Animated.View
            accessibilityElementsHidden={!opened}
            importantForAccessibility={opened ? 'auto' : 'no-hide-descendants'}
            style={[styles.menu, { width }, drawer]}
          >
            {mounted && !docked && <OnSidebar>{menu}</OnSidebar>}
          </Animated.View>
          <Animated.View style={[styles.screen, screen]}>
            <View
              accessibilityElementsHidden={opened}
              importantForAccessibility={opened ? 'no-hide-descendants' : 'auto'}
              style={styles.fill}
            >
              {children}
            </View>
            <Animated.View
              pointerEvents={opened ? 'auto' : 'none'}
              style={[StyleSheet.absoluteFill, styles.dim, dim]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Fechar o menu"
                onPress={close}
                style={styles.fill}
              />
            </Animated.View>
          </Animated.View>
        </View>
      </GestureDetector>
    </DrawerContext>
  );
}

/** O menu fixo ao lado da tela, numa janela larga. */
export const DockedMenu = ({ children }: { children: ReactNode }) => (
  <OnSidebar>
    <View testID="menu-fixo" style={styles.docked}>
      {children}
    </View>
  </OnSidebar>
);

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // O fundo do menu aparece também nos cantos da tela empurrada.
  host: { flex: 1, overflow: 'hidden', backgroundColor: colors.sidebar },
  menu: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  docked: {
    width: size.sidebar,
    backgroundColor: colors.sidebar,
    // Branco ao lado de branco: a linha fina diz onde o menu acaba.
    ...(WHITE_PAGES && { borderRightWidth: hairline, borderRightColor: colors.border }),
  },
  screen: {
    flex: 1,
    overflow: 'hidden',
    borderCurve: 'continuous',
    backgroundColor: colors.background,
    ...glassShadow,
  },
  dim: { backgroundColor: colors.dim },
});
