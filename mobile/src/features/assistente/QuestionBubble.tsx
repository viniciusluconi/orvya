import { Image } from 'expo-image';
import { memo } from 'react';
import { StyleSheet, View, Pressable } from 'react-native';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { Text } from '@/components/Text';
import { showMenu } from '@/lib/dialogs';
import { extensionOf } from '@/lib/file-rules';
import { bytes, time } from '@/lib/format';
import { colors, radius, space } from '@/theme';
import { useCopy } from './CopyButton';
import { MENTION_LINK, openAnswerLink } from './links';
import { isKnownType, MENTIONS, RecordChip, skillIcon } from './RecordChip';
import type { AttachmentPart, Message, Skill } from './types';

/** Tipo do arquivo, como a pessoa o chama. */
function fileKind({ name, mime }: AttachmentPart): string {
  if (mime.startsWith('image/')) return 'Imagem';
  if (mime === 'application/pdf') return 'PDF';
  return extensionOf(name).toUpperCase() || 'Arquivo';
}

/** O arquivo enviado. Só há miniatura no aparelho que o enviou: o servidor guarda, mas não devolve. */
function SentFile({ file }: { file: AttachmentPart }) {
  const detail = `${fileKind(file)} · ${bytes(file.size)}`;
  return (
    <View accessible accessibilityLabel={`Arquivo anexado: ${file.name}, ${detail}`} style={styles.file}>
      {file.uri && file.mime.startsWith('image/') ? (
        <Image source={file.uri} style={styles.thumbnail} contentFit="cover" />
      ) : (
        <FileTypeIcon name={file.name} mime={file.mime} size={32} />
      )}
      <View style={styles.fileText}>
        <Text numberOfLines={1}>{file.name}</Text>
        <Text variant="small" tone="muted">
          {detail}
        </Text>
      </View>
    </View>
  );
}

/** Pergunta da pessoa: os anexos e, no balão, a habilidade, os registros citados e o texto como ela escreveu. */
export const QuestionBubble = memo(function QuestionBubble({
  message,
  skills,
}: {
  message: Message;
  skills: Skill[];
}) {
  const copy = useCopy();
  const files = message.parts.filter((part): part is AttachmentPart => part.type === 'attachment');
  const skill = message.skill ? skills.find((other) => other.id === message.skill) : null;
  const mentions = message.mentions.filter(({ type }) => isKnownType(type));
  const chips = !!message.skill || mentions.length > 0;
  const copyQuestion = () => void copy(message.content, 'Pergunta copiada.');
  return (
    <View style={styles.question}>
      {files.map((file, index) => (
        <SentFile key={`${file.name}${index}`} file={file} />
      ))}
      {(chips || !!message.content) && (
        <View style={styles.bubble}>
          {chips && (
            <View style={styles.chips}>
              {message.skill && (
                <RecordChip
                  highlighted
                  icon={skillIcon(message.skill)}
                  label={`/${skill?.label ?? 'Habilidade'}`}
                />
              )}
              {mentions.map((mention) => (
                <RecordChip
                  key={`${mention.type}:${mention.id}`}
                  icon={MENTIONS[mention.type].icon}
                  label={mention.label || MENTIONS[mention.type].label}
                  onPress={() => openAnswerLink(MENTION_LINK[mention.type](mention.id))}
                />
              ))}
            </View>
          )}
          {!!message.content && (
            <Pressable
              accessible
              accessibilityLabel={`Você, ${time(message.createdAt)}: ${message.content}`}
              accessibilityActions={[{ name: 'copy', label: 'Copiar' }]}
              onAccessibilityAction={copyQuestion}
              onLongPress={() => showMenu([{ label: 'Copiar', onPress: copyQuestion }])}
            >
              <Text variant="reading">{message.content}</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  question: { alignItems: 'flex-end', gap: space.sm, paddingLeft: '12%' },
  file: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    width: 234,
    maxWidth: '100%',
    minHeight: 56,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.control,
  },
  fileText: { flex: 1 },
  thumbnail: { width: 32, height: 32, borderRadius: radius.badge },
  bubble: {
    maxWidth: '100%',
    gap: space.sm,
    padding: space.lg,
    borderRadius: 24,
    borderTopRightRadius: 0,
    borderCurve: 'continuous',
    backgroundColor: colors.neutral,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm - 2 },
});
