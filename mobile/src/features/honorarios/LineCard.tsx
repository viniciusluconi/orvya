import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { IconButton } from '@/components/Button';
import { Text } from '@/components/Text';
import { space } from '@/theme';

/** Uma linha do formulário. Sozinha, são só os campos; com outras, cada uma ganha o nome e o "Remover" por cima. */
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
    <View style={[styles.fields, styles.line]}>
      <View style={styles.header}>
        <Text variant="heading" accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <IconButton icon="trash-alt" label={`Remover ${title}`} small onPress={onRemove} />
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.lg },
  line: { paddingTop: space.sm },
  header: { flexDirection: 'row', alignItems: 'center', marginVertical: -space.xs },
  title: { flex: 1 },
});
