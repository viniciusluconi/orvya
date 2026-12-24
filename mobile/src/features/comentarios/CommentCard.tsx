import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { Skeleton } from '@/components/Loading';
import { Menu, spokenActions, type MenuAction } from '@/components/Menu';
import { Block } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime } from '@/lib/format';
import { colors, space } from '@/theme';

export interface RecordComment {
  id: string;
  text: string;
  createdAt: string;
  /** Vazio quando o autor não existe mais. */
  authorName: string | null;
  canDelete: boolean;
}

/** Um comentário, num bloco. O toque longo copia ou exclui; o toque simples só recolhe o teclado. */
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
  const actions: MenuAction[] = [
    { label: 'Copiar', icon: 'copy', onPress: onCopy },
    ...(onDelete
      ? [{ label: 'Excluir', icon: 'trash-alt' as const, destructive: true, onPress: onDelete }]
      : []),
  ];
  return (
    <Menu menu={{ actions }} trigger="hold">
      <Block>
        <Pressable
          accessible
          accessibilityLabel={`${author}, ${when}. ${comment.text}`}
          accessibilityActions={spokenActions({ actions })}
          onAccessibilityAction={({ nativeEvent }) =>
            actions.find(({ label }) => label === nativeEvent.actionName)?.onPress()
          }
          onPress={Keyboard.dismiss}
          style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.pressed }]}
        >
          <Text variant="small" tone="muted">
            <Text variant="smallStrong">{author}</Text>
            {` · ${when}`}
          </Text>
          <Text>{comment.text}</Text>
        </Pressable>
      </Block>
    </Menu>
  );
}

/** Carregando: blocos no fim da área, onde a conversa vai aparecer. */
export function CommentsSkeleton() {
  return (
    <View
      accessible
      accessibilityLabel="Carregando"
      accessibilityState={{ busy: true }}
      style={styles.skeleton}
    >
      {[70, 45, 85].map((width) => (
        <Block key={width} padded style={styles.loading}>
          <Skeleton width="50%" height={12} />
          <Skeleton width={`${width}%`} height={14} />
        </Block>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.xs, padding: space.lg },
  skeleton: { flex: 1, justifyContent: 'flex-end', gap: space.md, padding: space.lg },
  loading: { gap: space.sm + 2 },
});
