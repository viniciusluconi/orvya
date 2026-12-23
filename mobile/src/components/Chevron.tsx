import { useEffect } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { colors } from '@/theme';
import { motion } from '@/theme/motion';
import { Icon } from './Icon';

/** Seta de abrir e recolher uma parte da tela: gira quando ela muda. */
export function Chevron({
  open,
  size = 16,
  color = colors.muted,
}: {
  open: boolean;
  size?: number;
  color?: string;
}) {
  const turn = useSharedValue(open ? 180 : 0);
  useEffect(() => {
    turn.set(withSpring(open ? 180 : 0, motion.slide));
  }, [open, turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get()}deg` }] }));
  return (
    <Animated.View style={style}>
      <Icon name="angle-down" size={size} color={color} />
    </Animated.View>
  );
}
