import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '@/components/Text';
import { space } from '@/theme';

/** Cabe "Responsável", o rótulo mais comum, no menor tamanho de letra. */
const LABEL_WIDTH = 78;

/** "Rótulo: valor" dos cartões: o rótulo em cinza numa coluna que acompanha o tamanho da letra. */
export function LabeledRow({ label, children }: { label: string; children: ReactNode }) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.row}>
      <Text
        variant="small"
        tone="muted"
        style={[styles.label, { width: LABEL_WIDTH * Math.min(fontScale, 1.4) }]}
      >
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
