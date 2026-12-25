import type { BlurViewProps } from 'expo-blur';
import { StyleSheet, View } from 'react-native';
import { colors } from '@/theme';

/**
 * No Android, o vidro é uma superfície cheia. Desfocar o que está atrás custa caro nos aparelhos simples e não existe antes
 * do Android 12; o tom e a sombra da marca ficam os mesmos em todos.
 */
export function Blur({ intensity: _intensity, tint: _tint, style, children, ...props }: BlurViewProps) {
  return (
    // Já vem antes do conteúdo. Com a ordem negativa do iPhone, ela iria para trás do fundo da barra e sumiria.
    <View {...props} style={[style, styles.behind]}>
      <View style={[StyleSheet.absoluteFill, styles.solid]} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ solid: { backgroundColor: colors.raised }, behind: { zIndex: 0 } });
