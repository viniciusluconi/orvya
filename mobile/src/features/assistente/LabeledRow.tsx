import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '@/components/Text';
import { space } from '@/theme';

/** Largura média de uma letra do rótulo, para a coluna acompanhar o maior deles, como no web. */
const LETTER = 6.6;
/** Daqui em diante o rótulo quebra em duas linhas, e o valor não fica espremido. */
const LABEL_MAX = 112;

/** Coluna dos rótulos de um cartão: a mesma em todas as linhas dele. */
export const labelWidth = (labels: (string | null)[]) =>
  Math.min(LABEL_MAX, Math.max(0, ...labels.map((label) => label?.length ?? 0)) * LETTER);

/** "Rótulo: valor" dos cartões, com o rótulo em cinza na coluna dele. */
export function LabeledRow({
  label,
  width,
  children,
}: {
  label: string;
  /** `labelWidth` dos rótulos do cartão. */
  width: number;
  children: ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.row}>
      <Text variant="small" tone="muted" style={[styles.label, { width: width * Math.min(fontScale, 1.4) }]}>
        {label}
      </Text>
      <View style={styles.value}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm + 2 },
  label: { lineHeight: 18 },
  value: { flex: 1 },
});
