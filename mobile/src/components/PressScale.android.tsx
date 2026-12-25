import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { colors } from '@/theme';

export interface PressScaleProps extends Omit<PressableProps, 'style' | 'children'> {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Somado ao estilo enquanto o dedo está na tela. */
  pressedStyle?: StyleProp<ViewStyle>;
  /** Só no iPhone, em que a superfície encolhe sob o dedo. */
  to?: number;
}

/** Toque com a resposta do Android: a onda que sai do dedo, dentro do contorno do botão. */
export function PressScale({
  children,
  style,
  pressedStyle,
  to: _to,
  onPressIn,
  onPressOut,
  ...props
}: PressScaleProps) {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      {...props}
      android_ripple={RIPPLE}
      onPressIn={(event) => {
        setPressed(true);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        onPressOut?.(event);
      }}
      style={[style, pressed && pressedStyle, styles.clip]}
    >
      {children}
    </Pressable>
  );
}

const RIPPLE = { color: colors.pressed, foreground: true };
// A onda acaba no canto arredondado do botão.
const styles = StyleSheet.create({ clip: { overflow: 'hidden' } });
