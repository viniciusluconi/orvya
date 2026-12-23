import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '@/components/Text';
import { colors, space } from '@/theme';

const LOOP = { easing: Easing.inOut(Easing.ease), reduceMotion: ReduceMotion.System };

function Dot({ delay }: { delay: number }) {
  const lift = useSharedValue(0);
  useEffect(() => {
    lift.set(
      withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(1, { duration: 360, ...LOOP }),
            withTiming(0, { duration: 360, ...LOOP }),
            withTiming(0, { duration: 480, ...LOOP }),
          ),
          -1,
        ),
      ),
    );
  }, [delay, lift]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.35 + lift.get() * 0.65,
    transform: [{ translateY: -3 * lift.get() }],
  }));
  return <Animated.View style={[styles.dot, style]} />;
}

/** Antes da primeira etapa. Os pontos ficam parados para quem reduz o movimento no iPhone. */
export function Thinking() {
  return (
    <View style={styles.thinking}>
      <View style={styles.dots}>
        {[0, 150, 300].map((delay) => (
          <Dot key={delay} delay={delay} />
        ))}
      </View>
      <Text variant="smallStrong" tone="muted">
        Pensando…
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  thinking: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 24 },
  dots: { flexDirection: 'row', gap: space.xs },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.primary },
});
