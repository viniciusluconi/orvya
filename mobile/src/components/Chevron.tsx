import { useEffect } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { colors, type Color } from '@/theme';
import { motion } from '@/theme/motion';
import { Icon } from './Icon';

/** Seta de abrir e recolher uma parte da tela: gira quando ela muda. */
export function Chevron({ open, color = colors.action }: { open: boolean; color?: Color }) {
  const turn = useSharedValue(open ? 180 : 0);
  useEffect(() => {
    turn.set(withSpring(open ? 180 : 0, motion.slide));
  }, [open, turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get()}deg` }] }));
  return (
    <Animated.View style={style}>
      <Icon name="angle-down" size="small" color={color} />
    </Animated.View>
  );
}
