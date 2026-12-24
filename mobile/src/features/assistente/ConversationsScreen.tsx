import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActionRow } from '@/components/ActionRow';
import { useToday } from '@/components/Calendar';
import { SearchField } from '@/components/Field';
import { HeaderIcons } from '@/components/Header';
import { Icon } from '@/components/Icon';
import { SkeletonRows } from '@/components/Loading';
import type { MenuContent } from '@/components/Menu';
import { RowMeta } from '@/components/Row';
import { GroupedList, GroupTitle, ListHeader } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Page } from '@/components/Surface';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { goBack } from '@/lib/navigation';
import { colors, space } from '@/theme';
import { CHATS_LIMIT, useChats } from './api';
import { useChatActions } from './chatActions';
import { openAssistant } from './open';
import { RenameSheet } from './RenameSheet';
import { chatWhen, groupChats } from './time';
import type { Chat } from './types';

/** As conversas da pessoa com o Assistente, por época. Só ela as vê. */
export function ConversationsScreen() {
  const { atual } = useLocalSearchParams<{ atual?: string }>();
  const { readOnly } = usePerms();
  const today = useToday();
  const actions = useChatActions();
  const [search, setSearch] = useState('');
  const [renaming, setRenaming] = useState<Chat | null>(null);
  const query = useChats(search);
  const chats = query.data ?? [];

  const open = (chat: Chat) => {
    // A conversa de onde a pessoa veio está logo abaixo desta tela.
    if (chat.id === atual) goBack();
    else router.push(`/assistente/${chat.id}` as Href);
  };
  // Quem veio de uma conversa ainda em branco volta para ela, em vez de empilhar outra.
  const startNew = () => (atual ? openAssistant() : goBack());
  const menuOf = (chat: Chat): MenuContent => ({
    actions: [
      { label: 'Abrir', icon: 'message-dots', onPress: () => open(chat) },
      {
        label: chat.pinned ? 'Desafixar' : 'Fixar',
        icon: 'pin',
        hidden: readOnly,
        onPress: () => actions.togglePin(chat),
      },
      { label: 'Renomear', icon: 'edit', hidden: readOnly, onPress: () => setRenaming(chat) },
      {
        label: 'Excluir',
        icon: 'trash-alt',
        hidden: readOnly,
        destructive: true,
        onPress: () => void actions.remove(chat),
      },
    ],
  });

  return (
    <Page>
      <Stack.Screen
        options={{
          title: 'Conversas',
          headerRight: () => (
            <HeaderIcons
              items={[{ icon: 'comment-plus', label: 'Nova conversa', hidden: readOnly, onPress: startNew }]}
            />
          ),
        }}
      />
      <GroupedList
        testID="conversas"
        sections={groupChats(chats, today)}
        loading={query.isPending}
        error={query.data ? null : query.error}
        onRefresh={query.refetch}
        header={
          <ListHeader>
            <SearchField value={search} onSearch={setSearch} label="Pesquisar no histórico" />
          </ListHeader>
        }
        skeleton={<SkeletonRows rows={5} />}
        empty={
          <EmptyState
            illustration="empty"
            title={search ? `Nenhuma conversa com “${search}”.` : 'Nenhuma conversa ainda'}
            description={search ? undefined : 'Suas conversas com o Assistente aparecem aqui. Só você as vê.'}
          />
        }
        renderHeader={(section) => <GroupTitle title={section.title} />}
        renderItem={(chat) => (
          <ActionRow
            name={chat.title}
            onPress={() => open(chat)}
            menu={menuOf(chat)}
            quick={
              readOnly
                ? []
                : [
                    {
                      label: chat.pinned ? 'Desafixar' : 'Fixar',
                      icon: 'pin',
                      onPress: () => actions.togglePin(chat),
                    },
                    {
                      label: 'Excluir',
                      icon: 'trash-alt',
                      tone: 'danger',
                      onPress: () => void actions.remove(chat),
                    },
                  ]
            }
            accessibilityLabel={[
              chat.title,
              chat.pinned && 'fixada',
              chatWhen(chat, today),
              chat.id === atual && 'conversa aberta',
            ]
              .filter(Boolean)
              .join(', ')}
          >
            <View style={styles.title}>
              <Text
                variant="medium"
                tone={chat.id === atual ? 'primary' : 'default'}
                numberOfLines={1}
                style={styles.titleText}
              >
                {chat.title}
              </Text>
              {chat.pinned && <Icon name="pin" size="small" color={colors.muted} />}
            </View>
            <RowMeta>{chatWhen(chat, today)}</RowMeta>
          </ActionRow>
        )}
        footer={
          chats.length >= CHATS_LIMIT ? (
            <Text variant="small" tone="muted" align="center" style={styles.limit}>
              {`Mostrando as ${CHATS_LIMIT} conversas mais recentes. Use a busca para achar as outras.`}
            </Text>
          ) : undefined
        }
      />
      <RenameSheet chat={renaming} onClose={() => setRenaming(null)} onSave={actions.rename} />
    </Page>
  );
}

const styles = StyleSheet.create({
  title: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  titleText: { flexShrink: 1 },
  limit: { padding: space.lg },
});
