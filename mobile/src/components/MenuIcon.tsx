import { StyleSheet, View } from 'react-native';
import { colors } from '@/theme';

/** Dois traços, o de baixo mais curto: o sinal de menu lateral dos apps de iPhone. */
export function MenuIcon() {
  return (
    <View style={styles.icon}>
      <View style={styles.line} />
      <View style={[styles.line, styles.short]} />
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { width: 20, gap: 7 },
  line: { height: 2, borderRadius: 1, backgroundColor: colors.text },
  short: { width: 13 },
});
