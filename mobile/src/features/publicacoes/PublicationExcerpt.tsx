import { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { colors, radius, space } from '@/theme';
import { ReadingText } from './PublicationTextCard';
import { publicationName } from './rules';
import { highlightSegments, publicationPreview, publicationText, readingBlocks } from './text';
import type { Publication } from './types';

/** Começo do texto no alto do formulário; o texto inteiro abre numa folha, sem perder o que já foi preenchido. */
export function PublicationExcerpt({ publication: p }: { publication: Publication }) {
  const [open, setOpen] = useState(false);
  const preview = publicationPreview(p.content);
  return (
    <View style={styles.box}>
      <Text variant="smallStrong" tone="muted">
        {publicationName(p)}
      </Text>
      <Text numberOfLines={3}>{preview || 'Conteúdo da publicação não informado.'}</Text>
      {!!preview && (
        <Button
          title="Ver texto da publicação"
          variant="link"
          size="sm"
          onPress={() => setOpen(true)}
          style={styles.more}
        />
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title={publicationName(p)} tall>
        {open && (
          <FlatList
            data={readingBlocks(highlightSegments(publicationText(p.content), { rules: true }))}
            keyExtractor={(_, index) => String(index)}
            renderItem={({ item, index }) => <ReadingText block={item} first={index === 0} />}
            contentContainerStyle={styles.text}
          />
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: colors.field,
  },
  more: { alignSelf: 'flex-start', marginLeft: -space.sm },
  text: { paddingHorizontal: space.lg, paddingBottom: space.xxl },
});
