import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { PickerField } from '@/components/Field';
import { MultiOptionSheet } from '@/components/Select';
import { Text } from '@/components/Text';
import { radius, space } from '@/theme';
import { useTagNames, useTags, type TagRef } from './api';
import { TagDot, tagLook } from './TagDot';

export { useTagNames, type TagRef } from './api';
export { TagsSheet } from './TagsSheet';

/** Etiquetas coloridas de um registro, com "+N" quando passam de `max`. Sem etiquetas, não ocupa espaço. */
export function TagChips({ tags, max }: { tags: TagRef[] | null | undefined; max?: number }) {
  if (!tags?.length) return null;
  const visible = max ? tags.slice(0, max) : tags;
  const rest = tags.length - visible.length;
  return (
    <View
      accessible
      accessibilityLabel={`Etiquetas: ${tags.map((tag) => tag.name).join(', ')}`}
      style={styles.chips}
    >
      {visible.map((tag) => {
        const look = tagLook(tag.color);
        return (
          <View key={tag.id} style={[styles.chip, { backgroundColor: look.background }]}>
            <Text variant="tiny" numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: look.text }}>
              {tag.name}
            </Text>
          </View>
        );
      })}
      {rest > 0 && <Badge>{`+${rest}`}</Badge>}
    </View>
  );
}

/** Filtro por etiquetas, para as folhas de filtro. Sem etiquetas no escritório, não aparece, como no web. */
export function TagsFilterField({
  value,
  onChange,
}: {
  value: string[];
  onChange: (tagIds: string[]) => void;
}) {
  const { data: tags = [] } = useTags();
  const nameOf = useTagNames();
  const [open, setOpen] = useState(false);
  if (!tags.length) return null;
  return (
    <>
      <PickerField
        label="Etiquetas"
        value={value.map(nameOf).join(', ')}
        placeholder="Todas"
        onPress={() => setOpen(true)}
        onClear={() => onChange([])}
      />
      <MultiOptionSheet
        open={open}
        onClose={() => setOpen(false)}
        title="Etiquetas"
        options={tags.map((tag) => ({
          value: tag.id,
          label: tag.name,
          leading: <TagDot color={tag.color} />,
        }))}
        value={value}
        onApply={onChange}
      />
    </>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs, maxWidth: '100%' },
  // A mesma forma de `Badge`, que costuma vir ao lado.
  chip: {
    justifyContent: 'center',
    minHeight: 22,
    maxWidth: 160,
    paddingHorizontal: space.sm,
    paddingVertical: 3,
    borderRadius: radius.badge,
  },
});
