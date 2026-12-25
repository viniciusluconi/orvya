import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { Icon } from '@/components/Icon';
import { Block } from '@/components/Surface';
import { Text } from '@/components/Text';
import type { PickedFile } from '@/lib/file-rules';
import { bytes } from '@/lib/format';
import { radius, space } from '@/theme';
import { isPhoto } from './attachments';

/** Arquivos que vão com a próxima mensagem, numa fileira que rola para o lado. */
export function AttachedFiles({
  files,
  onRemove,
}: {
  files: PickedFile[];
  onRemove: (file: PickedFile) => void;
}) {
  if (!files.length) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      contentContainerStyle={styles.files}
    >
      {files.map((file) => (
        <Block key={file.uri} style={styles.file}>
          <View accessible accessibilityLabel={`${file.name}, ${bytes(file.size)}`} style={styles.content}>
            {isPhoto(file) ? (
              <Image source={file.uri} style={styles.photo} contentFit="cover" />
            ) : (
              <FileTypeIcon name={file.name} mime={file.mime} />
            )}
            <View style={styles.texts}>
              <Text variant="small" numberOfLines={1}>
                {file.name}
              </Text>
              <Text variant="tiny" tone="muted">
                {bytes(file.size)}
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Tirar ${file.name}`}
            hitSlop={12}
            onPress={() => onRemove(file)}
          >
            <Icon name="times" size="small" />
          </Pressable>
        </Block>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  files: { gap: space.sm, paddingHorizontal: space.md, paddingTop: space.md },
  file: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    maxWidth: 220,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.control,
  },
  content: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 1 },
  photo: { width: 32, height: 32, borderRadius: radius.badge },
  texts: { flexShrink: 1 },
});
