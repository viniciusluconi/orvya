import { Children, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { space } from '@/theme';

/** Dois campos curtos lado a lado. Em tela estreita ou com letra grande, um fica embaixo do outro. */
export function FieldPair({ children }: { children: ReactNode }) {
  const { fontScale } = useWindowDimensions();
  // Largura em que cabem uma data e um valor em reais; abaixo disso, a linha quebra.
  const cell = { flexGrow: 1, flexBasis: 150 * Math.min(fontScale, 1.4) };
  return (
    <View style={styles.pair}>
      {Children.map(children, (child) => (
        <View style={cell}>{child}</View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, rowGap: space.lg },
});
