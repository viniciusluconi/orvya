import { useEffect } from 'react';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '@/components/Text';

/** Texto que clareia e escurece enquanto o Assistente trabalha. Fica parado para quem reduz o movimento no iPhone. */
export function Pulse({ children }: { children: string }) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.set(
      withRepeat(
        withTiming(0.45, {
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          reduceMotion: ReduceMotion.System,
        }),
        -1,
        true,
      ),
    );
  }, [opacity]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View style={pulse}>
      <Text tone="muted" accessibilityLiveRegion="polite">
        {children}
      </Text>
    </Animated.View>
  );
}
