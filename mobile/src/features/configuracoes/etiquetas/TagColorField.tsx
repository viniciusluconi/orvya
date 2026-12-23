import { Pressable, StyleSheet, View } from 'react-native';
import { Field } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { tagLook } from '@/features/etiquetas/TagDot';
import { haptics } from '@/lib/haptics';
import { colors, size, space } from '@/theme';
import { TAG_COLORS } from './tags';

/** Cores em círculos, com o nome embaixo: a cor sozinha não basta para quem não a distingue. */
export function TagColorField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
  error?: string;
}) {
  return (
    <Field label={label} error={error}>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.colors}>
        {TAG_COLORS.map((color) => {
          const selected = color.value === value;
          const look = tagLook(color.value);
          return (
            <Pressable
              key={color.value}
              accessibilityRole="radio"
              accessibilityLabel={color.label}
              accessibilityState={{ checked: selected }}
              onPress={() => {
                if (selected) return;
                haptics.selection();
                onChange(color.value);
              }}
              style={styles.color}
            >
              <View style={[styles.ring, selected && { borderColor: look.background }]}>
                <View style={[styles.circle, { backgroundColor: look.background }]}>
                  {selected && <Icon name="check" size={18} color={look.text} strokeWidth={2.4} />}
                </View>
              </View>
              <Text variant="small" tone={selected ? 'default' : 'muted'} align="center">
                {color.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Field>
  );
}

const RING = size.touch;
const CIRCLE = RING - 8;

const styles = StyleSheet.create({
  colors: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.md },
  color: { alignItems: 'center', gap: space.xs, minWidth: 60, paddingHorizontal: 2 },
  ring: {
    width: RING,
    height: RING,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.background,
    borderRadius: RING / 2,
  },
  circle: {
    width: CIRCLE,
    height: CIRCLE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: CIRCLE / 2,
  },
});
