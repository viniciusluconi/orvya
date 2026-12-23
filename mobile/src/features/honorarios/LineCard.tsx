import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { IconButton } from '@/components/Button';
import { Text } from '@/components/Text';
import { colors, radius, space } from '@/theme';

/** Uma linha do formulário. Sozinha, os campos ficam soltos; com outras, cada uma vai num quadro com nome e "Remover". */
export function LineCard({
  title,
  single,
  onRemove,
  children,
}: {
  title: string;
  single: boolean;
  onRemove: () => void;
  children: ReactNode;
}) {
  if (single) return <View style={styles.fields}>{children}</View>;
  return (
    <View style={[styles.fields, styles.card]}>
      <View style={styles.header}>
        <Text variant="heading" accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <IconButton icon="trash-alt" label={`Remover ${title}`} onPress={onRemove} />
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.lg },
  card: {
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
  },
  header: { flexDirection: 'row', alignItems: 'center', marginVertical: -space.xs },
  title: { flex: 1 },
});
