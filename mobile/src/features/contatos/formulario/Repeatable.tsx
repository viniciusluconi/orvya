import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Text } from '@/components/Text';
import { colors, hairline, space } from '@/theme';

/** Linhas que se repetem (telefones, e-mails…). Cada linha recebe a própria lixeira, para pôr ao lado do primeiro rótulo. */
export function Repeatable<T extends { key: number }>({
  title,
  noun,
  addLabel,
  rows,
  max,
  onAdd,
  onRemove,
  children,
}: {
  title?: string;
  /** Nome de uma linha, para o VoiceOver ("telefone"). */
  noun: string;
  addLabel: string;
  rows: T[];
  /** Limite do servidor. */
  max: number;
  onAdd: () => void;
  onRemove: (row: T) => void;
  children: (row: T, remove: ReactNode) => ReactNode;
}) {
  return (
    <View style={styles.group}>
      {!!title && (
        <Text tone="muted" accessibilityRole="header">
          {title}
        </Text>
      )}
      {rows.map((row, index) => (
        <View key={row.key} style={[styles.row, index > 0 && styles.divided]}>
          {children(
            row,
            <IconButton
              icon="trash-alt"
              label={`Remover ${noun} ${index + 1}`}
              color={colors.muted}
              size={28}
              iconSize={16}
              onPress={() => onRemove(row)}
              style={styles.remove}
            />,
          )}
        </View>
      ))}
      {rows.length < max && (
        <Button title={addLabel} icon="plus" variant="link" onPress={onAdd} style={styles.add} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md },
  row: { gap: space.lg },
  divided: { paddingTop: space.lg, borderTopWidth: hairline, borderTopColor: colors.border },
  remove: { marginLeft: 'auto', marginVertical: -4 },
  add: { alignSelf: 'flex-start', marginLeft: -space.sm },
});
