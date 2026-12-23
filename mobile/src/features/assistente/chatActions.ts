import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { haptics } from '@/lib/haptics';
import { KEYS, updateChat } from './api';
import { assistantError } from './errors';
import type { Chat, Conversation } from './types';

export const MAX_TITLE = 120;

/** Troca uma conversa nas listas e na tela dela, sem esperar o servidor. */
function patchChat(client: QueryClient, id: string, patch: Partial<Chat>) {
  client.setQueriesData<Chat[]>({ queryKey: KEYS.chats }, (chats) =>
    chats?.map((chat) => (chat.id === id ? { ...chat, ...patch } : chat)),
  );
  client.setQueryData<Conversation | null>(KEYS.chat(id), (conversation) =>
    conversation ? { ...conversation, chat: { ...conversation.chat, ...patch } } : conversation,
  );
}

/** Fixar, renomear e excluir uma conversa, na lista e dentro dela. */
export function useChatActions() {
  const client = useQueryClient();
  const toast = useToast();

  const change = async (chat: Chat, patch: { title?: string; pinned?: boolean }) => {
    patchChat(client, chat.id, patch);
    try {
      patchChat(client, chat.id, await updateChat(chat.id, patch));
    } catch (error) {
      patchChat(client, chat.id, { title: chat.title, pinned: chat.pinned });
      toast.error(assistantError(error));
    }
    void client.invalidateQueries({ queryKey: KEYS.chats });
  };

  return {
    togglePin: (chat: Chat) => {
      haptics.selection();
      void change(chat, { pinned: !chat.pinned });
    },
    /** Nome vazio desiste; o mesmo nome não muda nada. */
    rename: (chat: Chat, value: string) => {
      const title = value.trim().slice(0, MAX_TITLE);
      if (title && title !== chat.title) void change(chat, { title });
    },
    /** Pergunta antes. Devolve se a conversa foi excluída. */
    remove: async (chat: Chat): Promise<boolean> => {
      const confirmed = await confirm({
        title: 'Excluir conversa?',
        message: `“${chat.title}” e as mensagens dela serão excluídas. Itens criados a partir dela continuam no Orvya.`,
        confirmLabel: 'Excluir',
        destructive: true,
      });
      if (!confirmed) return false;
      try {
        await api.del(`/captain/chats/${chat.id}`);
      } catch (error) {
        toast.error(assistantError(error));
        return false;
      }
      client.setQueriesData<Chat[]>({ queryKey: KEYS.chats }, (chats) =>
        chats?.filter((other) => other.id !== chat.id),
      );
      // Avisa a tela da conversa, que pode estar aberta por baixo da lista.
      client.setQueryData(KEYS.chat(chat.id), null);
      void client.invalidateQueries({ queryKey: KEYS.chats });
      toast.success('Conversa excluída.');
      return true;
    },
  };
}
