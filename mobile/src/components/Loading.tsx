import { useEffect } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { colors, hairline, radius, space } from '@/theme';
import { Text } from './Text';

/** Bloco cinza que pulsa enquanto o conteúdo não chega. */
export function Skeleton({
  width = '100%',
  height = 16,
  round,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  round?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.set(
      withRepeat(
        withTiming(0.5, {
          duration: 1000,
          easing: Easing.bezier(0.4, 0, 0.6, 1),
          reduceMotion: ReduceMotion.System,
        }),
        -1,
        true,
      ),
    );
  }, [opacity]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View
      style={[
        { width, height, borderRadius: round ? height : radius.control, backgroundColor: colors.neutral },
        pulse,
        style,
      ]}
    />
  );
}

/** Linhas de lista em carregamento. */
export function SkeletonRows({ rows = 7, avatar }: { rows?: number; avatar?: boolean }) {
  return (
    <View accessible accessibilityLabel="Carregando" accessibilityState={{ busy: true }}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={styles.row}>
          {avatar && <Skeleton width={36} height={36} round />}
          <View style={styles.lines}>
            <Skeleton width={index % 2 ? '62%' : '74%'} height={14} />
            <Skeleton width={index % 3 ? '46%' : '54%'} height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Cartões em carregamento, para as telas de detalhe. */
export function SkeletonCards({ cards = 3 }: { cards?: number }) {
  return (
    <View style={styles.cards} accessible accessibilityLabel="Carregando" accessibilityState={{ busy: true }}>
      {Array.from({ length: cards }, (_, index) => (
        <View key={index} style={styles.card}>
          <Skeleton width="44%" height={18} />
          <Skeleton width="90%" height={14} />
          <Skeleton width="72%" height={14} />
        </View>
      ))}
    </View>
  );
}

export function Loading({ label = 'Carregando…' }: { label?: string }) {
  return (
    <View style={styles.center} accessible accessibilityLabel={label} accessibilityState={{ busy: true }}>
      <ActivityIndicator size="large" color={colors.primary} />
      <Text tone="muted">{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  lines: { flex: 1, gap: 10 },
  cards: { gap: space.lg },
  card: {
    gap: space.md,
    padding: space.xl,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: 36 },
});
