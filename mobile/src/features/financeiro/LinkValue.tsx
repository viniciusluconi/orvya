import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';
import { Text } from '@/components/Text';

/** Valor de uma linha de dados que leva ao registro (contato, processo, fatura). */
export function LinkValue({ href, children }: { href: string; children: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={10}
      onPress={() => router.push(href as Href)}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <Text tone="primary" align="right">
        {children}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: { flex: 1, alignItems: 'flex-end' },
  pressed: { opacity: 0.6 },
});
