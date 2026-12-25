import { useEffect } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { goBack } from '@/lib/navigation';
import { colors, layers, radius, size, space, useLayout, type Color } from '@/theme';
import { motion } from '@/theme/motion';
import { ScreenHeader } from './ScreenHeader';
import type { SheetFrameProps } from './SheetFrame';
import { RaisedScreen } from './Surface';

const CARD_HEIGHT = 860;

/**
 * Folha de formulário no Android: sobe do fim da tela, encostada nas laterais e embaixo; no tablet, é um cartão no meio. Fecha
 * puxando pelo alto dela, tocando fora ou com o voltar do sistema. Com alterações, a tela pergunta antes e ela fica no lugar.
 */
export function SheetFrame({ options, children }: SheetFrameProps) {
  const { height } = useWindowDimensions();
  const { wide } = useLayout();
  const insets = useSafeAreaInsets();
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  const locked = options.gestureEnabled === false;
  const top = insets.top + space.md;
  // A cor da tela de dentro: numa tela em blocos, o alto da folha também é o cinza dela.
  const { backgroundColor } = (options.headerStyle ?? {}) as { backgroundColor?: Color };

  useEffect(() => {
    progress.set(withSpring(1, motion.surface));
  }, [progress]);

  const pan = Gesture.Pan()
    .enabled(!locked)
    .activeOffsetY(8)
    .onUpdate((event) => drag.set(Math.max(0, event.translationY)))
    .onEnd((event) => {
      const closing = event.translationY > 120 || event.velocityY > 900;
      if (closing) scheduleOnRN(goBack);
      // Quem prefere continuar editando encontra a folha de volta no lugar.
      drag.set(closing ? withDelay(400, withTiming(0)) : withSpring(0, motion.surface));
    });
  const surface = useAnimatedStyle(() => ({
    transform: [{ translateY: interpolate(progress.get(), [0, 1], [height * 0.5, 0]) + drag.get() }],
  }));

  return (
    <View testID="folha" style={[styles.host, wide && styles.centered]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fechar"
        android_ripple={undefined}
        disabled={locked}
        onPress={goBack}
        style={[StyleSheet.absoluteFill, styles.backdrop]}
      />
      <Animated.View
        style={[
          styles.surface,
          backgroundColor !== undefined && { backgroundColor },
          wide ? [styles.card, { height: Math.min(height * 0.88, CARD_HEIGHT) }] : { height: height - top },
          surface,
        ]}
      >
        <GestureDetector gesture={pan}>
          <View collapsable={false}>
            <View style={styles.grabberArea}>
              <View style={styles.grabber} />
            </View>
            <ScreenHeader sheet options={options} canGoBack={false} />
          </View>
        </GestureDetector>
        <View style={styles.fill}>
          <RaisedScreen>{children}</RaisedScreen>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  host: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  centered: { justifyContent: 'center' },
  backdrop: { backgroundColor: colors.overlay },
  surface: {
    width: '100%',
    overflow: 'hidden',
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    backgroundColor: layers.white[1],
  },
  card: { maxWidth: size.sheet, borderRadius: radius.sheet },
  grabberArea: { alignItems: 'center', paddingVertical: space.sm },
  grabber: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.inactive },
});
