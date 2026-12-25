import { Pressable, StyleSheet } from 'react-native';
import { Icon } from '@/components/Icon';
import { Block, RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { colors, iconSize, size, space } from '@/theme';

/** Perguntas prontas, num bloco só: um toque, e ela vai. */
export function SuggestionList({
  labels,
  onChoose,
}: {
  labels: string[];
  onChoose: (index: number) => void;
}) {
  return (
    <Block>
      {labels.map((label, index) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          onPress={() => onChoose(index)}
          style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.pressed }]}
        >
          <Icon name="comment-alt" />
          <Text style={styles.label}>{label}</Text>
          {index < labels.length - 1 && (
            <RowLine inset={space.lg + iconSize.text + space.md} end={space.lg} />
          )}
        </Pressable>
      ))}
    </Block>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + 4,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  label: { flex: 1 },
});
