import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { Skeleton } from '@/components/Loading';
import { Text } from '@/components/Text';
import { showMenu } from '@/lib/dialogs';
import { dateTime } from '@/lib/format';
import { colors, radius, space } from '@/theme';

export interface RecordComment {
  id: string;
  text: string;
  createdAt: string;
  /** Vazio quando o autor não existe mais. */
  authorName: string | null;
  canDelete: boolean;
}

/** Um comentário. O toque longo copia ou exclui; o toque simples só recolhe o teclado. */
export function CommentCard({
  comment,
  onCopy,
  onDelete,
}: {
  comment: RecordComment;
  onCopy: () => void;
  onDelete?: () => void;
}) {
  const author = comment.authorName ?? 'Sistema';
  const when = dateTime(comment.createdAt);
  const actions = [
    { name: 'copy', label: 'Copiar', onPress: onCopy },
    ...(onDelete ? [{ name: 'delete', label: 'Excluir', onPress: onDelete, destructive: true }] : []),
  ];
  return (
    <Pressable
      accessible
      accessibilityLabel={`${author}, ${when}. ${comment.text}`}
      accessibilityActions={actions.map(({ name, label }) => ({ name, label }))}
      onAccessibilityAction={(event) =>
        actions.find((action) => action.name === event.nativeEvent.actionName)?.onPress()
      }
      onPress={Keyboard.dismiss}
      onLongPress={() => showMenu(actions)}
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.pressed }]}
    >
      <Text variant="small" tone="muted">
        <Text variant="smallStrong">{author}</Text>
        {` · ${when}`}
      </Text>
      <Text>{comment.text}</Text>
    </Pressable>
  );
}

/** Carregando: cartões no fim da área, onde a conversa vai aparecer. */
export function CommentsSkeleton() {
  return (
    <View
      accessible
      accessibilityLabel="Carregando"
      accessibilityState={{ busy: true }}
      style={styles.skeleton}
    >
      {[70, 45, 85].map((width) => (
        <View key={width} style={[styles.card, styles.loading]}>
          <Skeleton width="50%" height={12} />
          <Skeleton width={`${width}%`} height={14} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.xs,
    padding: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.control,
    borderCurve: 'continuous',
    backgroundColor: colors.background,
  },
  skeleton: { flex: 1, justifyContent: 'flex-end', gap: space.md, padding: space.lg },
  loading: { gap: space.sm + 2 },
});
