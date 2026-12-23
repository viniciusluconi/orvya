import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useRef } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { unconfirmed } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { useRefetchOnFocus, useRefresh } from '@/lib/lists';
import { colors, floatingShadow, radius, size, space } from '@/theme';
import { CommentCard, CommentsSkeleton, type RecordComment } from './CommentCard';
import { CommentComposer } from './CommentComposer';

/** Registros que recebem comentários da equipe. */
export type RecordEntity = 'MATTER' | 'CONSULTATION' | 'CONTACT';

/** Comentários que o servidor devolve: acima disso, só os mais recentes. */
const MAX_LIST = 500;
/** Quanto puxar além do comentário mais antigo para atualizar. */
const PULL = 72;

/** Comentários da equipe num registro: ocupa a área que recebe, rola sozinho e tem o campo de escrever no fim. */
export function CommentsPanel({ entity, id }: { entity: RecordEntity; id: string }) {
  const perms = usePerms();
  const toast = useToast();
  const client = useQueryClient();
  const insets = useSafeAreaInsets();
  const keyboard = useReanimatedKeyboardAnimation();
  const list = useRef<FlatList<RecordComment>>(null);
  const sent = useRef(false);
  const queryKey = ['comments', entity, id];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<RecordComment[]>('/comments', { entity, id }, { signal }),
  });
  useRefetchOnFocus(query);
  const refresh = useRefresh(() => query.refetch());
  // O painel vai até o fim da tela: o teclado toma o lugar do respiro da área segura.
  const lift = useAnimatedStyle(() => ({ paddingBottom: Math.max(insets.bottom, -keyboard.height.get()) }));

  const send = async (text: string, mentions: string[]) => {
    try {
      const created = await api.post<RecordComment>('/comments', { entity, id, text, mentions });
      sent.current = true;
      client.setQueryData<RecordComment[]>(queryKey, (all) => all && [...all, created]);
      return true;
    } catch (error) {
      toast.error(unconfirmed(error));
      return false;
    } finally {
      // Também sem resposta: o que entrou aparece na lista, e a pessoa não o envia de novo.
      void client.invalidateQueries({ queryKey, exact: true });
    }
  };

  const copy = async (comment: RecordComment) => {
    await Clipboard.setStringAsync(comment.text);
    toast.success('Comentário copiado.');
  };

  const remove = async (comment: RecordComment) => {
    const agreed = await confirm({
      title: 'Excluir comentário',
      message: 'Excluir este comentário? Não é possível desfazer.',
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (!agreed) return;
    try {
      await api.del(`/comments/${comment.id}`);
      client.setQueryData<RecordComment[]>(queryKey, (all) =>
        all?.filter((other) => other.id !== comment.id),
      );
      toast.success('Comentário excluído.');
    } catch (error) {
      toast.error(error);
    }
    void client.invalidateQueries({ queryKey, exact: true });
  };

  /** Quem escreveu vê o próprio comentário, mesmo lendo os antigos: só depois de ele entrar na lista há até onde rolar. */
  const showSent = () => {
    if (!sent.current) return;
    sent.current = false;
    list.current?.scrollToOffset({ offset: 0, animated: true });
  };

  // Na lista invertida, o controle do sistema só responderia ao gesto contrário, puxando do fim da conversa.
  const pull = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    if (contentOffset.y + layoutMeasurement.height - contentSize.height <= PULL) return;
    haptics.tap();
    refresh.onRefresh();
  };

  const comments = query.data;
  return (
    <Animated.View style={[styles.panel, lift]}>
      {comments?.length ? (
        <View style={styles.fill}>
          <FlatList
            ref={list}
            // Invertida, a lista abre no comentário mais novo e acompanha o teclado pelo fim.
            inverted
            data={[...comments].reverse()}
            keyExtractor={(comment) => comment.id}
            // Um comentário que chega não desloca o que está sendo lido.
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
            contentContainerStyle={styles.list}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            onContentSizeChange={showSent}
            onScrollEndDrag={pull}
            ListFooterComponent={
              comments.length >= MAX_LIST ? (
                <Text variant="small" tone="muted">
                  {`Mostrando os ${MAX_LIST} comentários mais recentes.`}
                </Text>
              ) : undefined
            }
            renderItem={({ item }) => (
              <CommentCard
                comment={item}
                onCopy={() => void copy(item)}
                onDelete={item.canDelete && !perms.readOnly ? () => void remove(item) : undefined}
              />
            )}
          />
          {refresh.refreshing && (
            <View pointerEvents="none" style={styles.refreshing}>
              <ActivityIndicator color={colors.muted} />
            </View>
          )}
        </View>
      ) : (
        <ScrollView
          style={styles.fill}
          contentContainerStyle={styles.state}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          refreshControl={<RefreshControl {...refresh} tintColor={colors.muted} />}
        >
          {comments ? (
            <EmptyState
              illustration="inbox"
              title="Nenhum comentário"
              description={
                perms.readOnly ? undefined : 'Converse com a equipe aqui. Digite @ para mencionar um colega.'
              }
            />
          ) : query.error ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <CommentsSkeleton />
          )}
        </ScrollView>
      )}
      {!perms.readOnly && (comments || !query.error) && (
        <CommentComposer key={`${entity} ${id}`} draftKey={[...queryKey, 'draft']} onSend={send} />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1 },
  list: {
    flexGrow: 1,
    gap: space.md,
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    padding: space.lg,
  },
  state: { flexGrow: 1 },
  refreshing: {
    position: 'absolute',
    top: space.md,
    alignSelf: 'center',
    padding: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
    ...floatingShadow,
  },
});
