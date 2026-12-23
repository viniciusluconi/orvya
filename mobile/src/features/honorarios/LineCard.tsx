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

/** Dois campos curtos lado a lado; um embaixo do outro quando a letra é grande ou a tela é estreita. */
export function FieldPair({ children }: { children: ReactNode }) {
  return <View style={styles.pair}>{children}</View>;
}

/** Estilo de cada campo do par. */
export const PAIR_ITEM = { flexGrow: 1, flexShrink: 1, flexBasis: 150 } as const;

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
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
});
