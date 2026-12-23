import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardAvoidingView, KeyboardProvider } from 'react-native-keyboard-controller';
import Animated, {
  Easing,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { colors, radius, size, space } from '@/theme';
import { IconButton } from './Button';
import { Text } from './Text';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Texto de apoio abaixo do título. */
  description?: string;
  children: ReactNode;
  /** Botões fixos no fim da folha, acima do teclado. */
  footer?: ReactNode;
  /** Ação à direita do título (ex.: "Limpar"). */
  action?: ReactNode;
  /** Ocupa quase a tela toda, para listas e buscas. Sem isso, a altura acompanha o conteúdo. */
  tall?: boolean;
  /** Impede fechar pelo gesto, pelo fundo e pelo X (ex.: enquanto salva). */
  locked?: boolean;
  /** Depois que a folha saiu da tela: o iPhone não abre uma tela em folha enquanto esta ainda está aberta. */
  onClosed?: () => void;
}

const openSheets = new Set<() => void>();

/** Fecha as folhas abertas, para quem muda de tela por fora delas (um aviso do iPhone tocado). As travadas ficam. */
export const closeSheets = () => openSheets.forEach((close) => close());

const OPEN = { duration: 420, dampingRatio: 0.9, reduceMotion: ReduceMotion.System };
const CLOSE = { duration: 200, easing: Easing.in(Easing.ease), reduceMotion: ReduceMotion.System };

/**
 * Folha que sobe do fim da tela: filtros, escolhas e formulários curtos. Fecha arrastando para baixo, tocando fora ou no
 * X. Fica acima de qualquer tela, inclusive de formulários abertos em folha.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  action,
  tall,
  locked,
  onClosed,
}: SheetProps) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(open);
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);

  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (!open || locked) return;
    openSheets.add(onClose);
    return () => void openSheets.delete(onClose);
  }, [open, locked, onClose]);

  const shown = useRef(false);
  useEffect(() => {
    if (shown.current && !mounted) onClosed?.();
    shown.current = mounted;
  }, [mounted, onClosed]);

  const unmount = useCallback(() => setMounted(false), []);
  useEffect(() => {
    if (!mounted) return;
    if (open) {
      drag.set(0);
      progress.set(withSpring(1, OPEN));
    } else {
      progress.set(
        withTiming(0, CLOSE, (finished) => {
          if (finished) scheduleOnRN(unmount);
        }),
      );
    }
  }, [open, mounted, drag, progress, unmount]);

  const pan = Gesture.Pan()
    .enabled(!locked)
    .activeOffsetY(8)
    .onUpdate((event) => drag.set(Math.max(0, event.translationY)))
    .onEnd((event) => {
      const closing = event.translationY > 120 || event.velocityY > 900;
      if (closing) scheduleOnRN(onClose);
      // Quem pergunta antes de fechar pode desistir: a folha que continua aberta volta ao lugar.
      drag.set(closing ? withDelay(CLOSE.duration + 100, withTiming(0)) : withSpring(0, OPEN));
    });

  const surface = useAnimatedStyle(() => ({
    transform: [{ translateY: interpolate(progress.get(), [0, 1], [height, 0]) + drag.get() }],
  }));
  const backdrop = useAnimatedStyle(() => ({ opacity: progress.get() }));

  if (!mounted) return null;
  const close = locked ? undefined : onClose;
  return (
    <Modal
      transparent
      visible
      statusBarTranslucent
      animationType="none"
      onRequestClose={close}
      supportedOrientations={['portrait', 'landscape']}
    >
      <GestureHandlerRootView style={styles.fill}>
        <KeyboardProvider>
          <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdrop]}>
            <Pressable
              style={styles.fill}
              onPress={close}
              accessibilityLabel="Fechar"
              accessibilityRole="button"
            />
          </Animated.View>
          <KeyboardAvoidingView
            behavior="padding"
            style={[styles.host, !tall && styles.inset, { paddingTop: insets.top }]}
            pointerEvents="box-none"
          >
            <SheetSurface animated={surface} pan={pan} maxHeight={height * 0.9} tall={tall}>
              {title !== undefined && (
                <View style={styles.header}>
                  <View style={styles.titles}>
                    <Text variant="bar" accessibilityRole="header" numberOfLines={2}>
                      {title}
                    </Text>
                    {!!description && (
                      <Text variant="support" tone="muted">
                        {description}
                      </Text>
                    )}
                  </View>
                  {action}
                  <IconButton
                    icon="times"
                    label="Fechar"
                    variant="neutral"
                    size={32}
                    iconSize={16}
                    disabled={locked}
                    onPress={onClose}
                  />
                </View>
              )}
              <View style={[styles.body, tall && styles.fill]}>{children}</View>
              {footer && <View style={styles.footer}>{footer}</View>}
            </SheetSurface>
          </KeyboardAvoidingView>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

function SheetSurface({
  animated,
  pan,
  maxHeight,
  tall,
  children,
}: {
  animated: ReturnType<typeof useAnimatedStyle>;
  pan: ReturnType<typeof Gesture.Pan>;
  maxHeight: number;
  tall?: boolean;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Animated.View
      accessibilityViewIsModal
      style={[
        styles.surface,
        { maxHeight },
        tall
          ? [styles.full, { height: maxHeight, paddingBottom: Math.max(insets.bottom, space.lg) }]
          : [styles.loose, { marginBottom: Math.max(insets.bottom - space.lg, space.sm) }],
        animated,
      ]}
    >
      <GestureDetector gesture={pan}>
        <View style={styles.grabberArea}>
          <View style={styles.grabber} />
        </View>
      </GestureDetector>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { backgroundColor: colors.overlay },
  host: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  inset: { paddingHorizontal: space.sm },
  surface: {
    // Com o teclado aberto, a folha encolhe: sem isso, o título e a pesquisa sairiam pelo alto da tela.
    flexShrink: 1,
    width: '100%',
    maxWidth: size.content,
    backgroundColor: colors.background,
    borderCurve: 'continuous',
  },
  full: { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet },
  // Folha curta: solta das bordas, como as do iOS.
  loose: { paddingBottom: space.lg, borderRadius: radius.sheet },
  grabberArea: { alignItems: 'center', paddingTop: space.sm, paddingBottom: space.sm },
  grabber: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.border },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.md,
  },
  titles: { flex: 1, gap: space.xs, paddingTop: 5 },
  body: { flexShrink: 1 },
  footer: {
    flexDirection: 'row',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
});
