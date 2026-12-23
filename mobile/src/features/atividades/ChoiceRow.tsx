import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, hairline, size, space } from '@/theme';

/** Opção das folhas de escolha desta área, com a marca na atual. */
export function ChoiceRow({
  label,
  detail,
  leading,
  selected,
  onPress,
}: {
  label: string;
  detail?: string;
  leading?: ReactNode;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityState={{ selected: !!selected }}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.pressed }]}
    >
      {leading}
      <View style={styles.texts}>
        <Text variant="input">{label}</Text>
        {!!detail && (
          <Text variant="small" tone="muted" numberOfLines={2}>
            {detail}
          </Text>
        )}
      </View>
      {selected && <Icon name="check" size={20} color={colors.primary} strokeWidth={2} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + 4,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 2,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  texts: { flex: 1, gap: 2 },
});
