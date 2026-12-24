import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Chevron } from '@/components/Chevron';
import { Divider } from '@/components/Surface';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { space } from '@/theme';

/**
 * Grupo opcional do formulário, com uma linha que o separa do que vem antes: começa fechado e se abre quando um envio aponta
 * erro nele, como no web.
 */
export function CollapsibleSection({
  title,
  summary,
  invalid,
  children,
}: {
  title: string;
  /** O que já há nele, à vista enquanto está fechado (ex.: "3 preenchidos"). */
  summary?: string;
  invalid: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [wasInvalid, setWasInvalid] = useState(invalid);
  if (invalid !== wasInvalid) {
    setWasInvalid(invalid);
    if (invalid) setOpen(true);
  }
  return (
    <View style={styles.section}>
      <Divider />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={summary ? `${title}, ${summary}` : title}
        accessibilityState={{ expanded: open }}
        hitSlop={space.md}
        onPress={() => {
          haptics.selection();
          setOpen(!open);
        }}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}
      >
        <Text variant="heading" style={styles.title}>
          {title}
        </Text>
        {!open && !!summary && (
          <Text variant="small" tone="muted">
            {summary}
          </Text>
        )}
        <Chevron open={open} />
      </Pressable>
      {open && children}
    </View>
  );
}

const styles = StyleSheet.create({
  // O mesmo respiro do formulário, para a linha ficar no meio do caminho entre dois títulos.
  section: { gap: space.xl },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1 },
  pressed: { opacity: 0.6 },
});
