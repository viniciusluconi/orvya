import { useState, type ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const DOWN = { duration: 110, reduceMotion: ReduceMotion.System };
const UP = { duration: 360, dampingRatio: 0.55, reduceMotion: ReduceMotion.System };

export interface PressScaleProps extends Omit<PressableProps, 'style' | 'children'> {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Somado ao estilo enquanto o dedo está na tela. */
  pressedStyle?: StyleProp<ViewStyle>;
  /** Quanto encolhe. Superfícies pequenas podem ceder mais. */
  to?: number;
}

/** Toque com a resposta do iOS: a superfície cede sob o dedo e volta com uma mola. */
export function PressScale({
  children,
  style,
  pressedStyle,
  to = 0.96,
  onPressIn,
  onPressOut,
  ...props
}: PressScaleProps) {
  const [pressed, setPressed] = useState(false);
  const down = useSharedValue(0);
  const scale = useAnimatedStyle(() => ({ transform: [{ scale: 1 - (1 - to) * down.get() }] }));
  return (
    <AnimatedPressable
      {...props}
      onPressIn={(event) => {
        setPressed(true);
        down.set(withTiming(1, DOWN));
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        down.set(withSpring(0, UP));
        onPressOut?.(event);
      }}
      style={[style, pressed && pressedStyle, scale]}
    >
      {children}
    </AnimatedPressable>
  );
}
