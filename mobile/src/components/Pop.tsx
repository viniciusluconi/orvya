import { useEffect, type ReactNode } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { motion } from '@/theme/motion';

/** Marca de uma escolha: salta quando a pessoa toca. A que já vem marcada aparece parada. */
export function Pop({ on, children }: { on: boolean; children: ReactNode }) {
  const scale = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    scale.set(withSpring(on ? 1 : 0, motion.touch));
  }, [on, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: Math.max(0, scale.get()) }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}
