import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Divider } from '@/components/Surface';
import { Text } from '@/components/Text';
import { space } from '@/theme';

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
        <Text variant="strong" accessibilityRole="header">
          {title}
        </Text>
      )}
      {rows.map((row, index) => (
        <View key={row.key} style={styles.row}>
          {index > 0 && <Divider />}
          {children(
            row,
            <IconButton
              icon="trash-alt"
              label={`Remover ${noun} ${index + 1}`}
              small
              onPress={() => onRemove(row)}
              style={styles.remove}
            />,
          )}
        </View>
      ))}
      {rows.length < max && (
        <Button title={addLabel} icon="plus" variant="neutral" onPress={onAdd} style={styles.add} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md },
  row: { gap: space.lg },
  remove: { marginLeft: 'auto', marginVertical: -4 },
  add: { alignSelf: 'flex-start' },
});
