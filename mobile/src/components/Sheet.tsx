import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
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
import { colors, radius, size, space, useLayout } from '@/theme';
import { motion } from '@/theme/motion';
import { GlassBackdrop } from './Glass';
import { ModalKeyboard } from './ModalKeyboard';
import { OnSheet } from './Surface';
import { Text } from './Text';
import { SheetToasts } from './ToastLayer';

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
  /** Impede fechar pelo gesto e pelo fundo (ex.: enquanto salva). */
  locked?: boolean;
  /** Depois que a folha saiu da tela: o iPhone não abre uma tela em folha enquanto esta ainda está aberta. */
  onClosed?: () => void;
}

const openSheets = new Set<() => void>();

/** Fecha as folhas abertas, para quem muda de tela por fora delas (um aviso do iPhone tocado). As travadas ficam. */
export const closeSheets = () => openSheets.forEach((close) => close());

/** Um cartão alto demais viraria uma coluna no meio do iPad. */
const CARD_HEIGHT = 760;
const CLOSE = { duration: 200, easing: Easing.in(Easing.ease), reduceMotion: ReduceMotion.System };

/**
 * Folha de vidro para filtros, escolhas e formulários curtos: no iPhone, sobe do fim da tela, encostada nas laterais e
 * embaixo; no iPad, é um cartão no meio da janela. Fecha arrastando para baixo ou tocando fora, sem botão no cabeçalho; no
 * VoiceOver, pelo puxador ou pelo gesto de voltar. Fica acima de qualquer tela, inclusive de formulários abertos em folha.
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
  const { wide } = useLayout();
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
      progress.set(withSpring(1, motion.surface));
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
      drag.set(closing ? withDelay(CLOSE.duration + 100, withTiming(0)) : withSpring(0, motion.surface));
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
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape']}
    >
      <GestureHandlerRootView style={styles.fill}>
        <ModalKeyboard>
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
            style={[styles.host, wide && styles.centered, { paddingTop: insets.top }]}
            pointerEvents="box-none"
          >
            <SheetSurface
              animated={surface}
              pan={pan}
              card={wide}
              maxHeight={wide ? Math.min(height * 0.86, CARD_HEIGHT) : height * 0.9}
              tall={tall}
              onClose={close}
            >
              {title !== undefined && (
                <View style={styles.header}>
                  <View style={styles.titles}>
                    <Text variant="heading" accessibilityRole="header" numberOfLines={2}>
                      {title}
                    </Text>
                    {!!description && <Text tone="muted">{description}</Text>}
                  </View>
                  {action}
                </View>
              )}
              <View style={[styles.body, tall && styles.fill]}>{children}</View>
              {footer && <View style={styles.footer}>{footer}</View>}
            </SheetSurface>
          </KeyboardAvoidingView>
          <SheetToasts />
        </ModalKeyboard>
      </GestureHandlerRootView>
    </Modal>
  );
}

function SheetSurface({
  animated,
  pan,
  card,
  maxHeight,
  tall,
  onClose,
  children,
}: {
  animated: ReturnType<typeof useAnimatedStyle>;
  pan: ReturnType<typeof Gesture.Pan>;
  /** Cartão solto no meio da janela, no lugar da folha presa embaixo. */
  card: boolean;
  maxHeight: number;
  tall?: boolean;
  /** Ausente na folha travada. */
  onClose?: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Animated.View
      testID="folha-de-vidro"
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
      style={[
        styles.surface,
        card && styles.card,
        { maxHeight, paddingBottom: card ? space.xl : Math.max(insets.bottom, space.lg) },
        tall && { height: maxHeight },
        animated,
      ]}
    >
      <GlassBackdrop style={[styles.glass, !card && styles.under]} />
      <GestureDetector gesture={pan}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fechar"
          disabled={!onClose}
          onPress={onClose}
          style={styles.grabberArea}
        >
          <View style={styles.grabber} />
        </Pressable>
      </GestureDetector>
      <OnSheet>{children}</OnSheet>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { backgroundColor: colors.overlay },
  host: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  centered: { justifyContent: 'center' },
  surface: {
    // Com o teclado aberto, a folha encolhe: sem isso, o título e a pesquisa sairiam pelo alto da tela.
    flexShrink: 1,
    width: '100%',
  },
  card: { maxWidth: size.sheet },
  glass: { borderRadius: radius.sheet, borderCurve: 'continuous' },
  // Desce além do fim da tela: a mola que sobe a folha e o canto do teclado não deixam uma fresta embaixo dela.
  under: { bottom: -radius.sheet * 2 },
  grabberArea: { alignItems: 'center', paddingTop: space.sm, paddingBottom: space.sm },
  grabber: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.inactive },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.md,
  },
  titles: { flex: 1, gap: space.xs },
  body: { flexShrink: 1 },
  footer: {
    flexDirection: 'row',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
});
