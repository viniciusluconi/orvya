import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, hairline, space } from '@/theme';

/** Grupo opcional do formulário: começa fechado e se abre quando um envio aponta erro nele, como no web. */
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
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={summary ? `${title}, ${summary}` : title}
        accessibilityState={{ expanded: open }}
        hitSlop={{ top: space.md, bottom: space.xs }}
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
        <Icon name={open ? 'angle-up' : 'angle-down'} size={16} color={colors.muted} />
      </Pressable>
      {open && children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingBottom: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  title: { flex: 1 },
  pressed: { opacity: 0.6 },
});
