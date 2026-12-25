import type { BlurViewProps } from 'expo-blur';
import { StyleSheet, View } from 'react-native';
import { colors } from '@/theme';

/**
 * No Android, o vidro é uma superfície cheia. Desfocar o que está atrás custa caro nos aparelhos simples e não existe antes
 * do Android 12; o tom e a sombra da marca ficam os mesmos em todos.
 */
export function Blur({ intensity: _intensity, tint: _tint, children, ...props }: BlurViewProps) {
  return (
    <View {...props}>
      <View style={[StyleSheet.absoluteFill, styles.solid]} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ solid: { backgroundColor: colors.raised } });
