import { Stack } from 'expo-router';
import { memo } from 'react';
import { HeaderIcons } from '@/components/Header';
import { TabHeader } from '@/components/Screen';

/**
 * Título e botões da barra do alto. Fica fora da conversa para a barra do iPhone não ser refeita a cada trecho de resposta
 * que chega: quem usa passa funções que não mudam.
 */
export const ConversationBar = memo(function ConversationBar({
  title,
  isNew,
  readOnly,
  tab,
  onList,
  onNew,
  onMore,
}: {
  title: string;
  /** Conversa ainda em branco: só a lista das outras interessa. */
  isNew: boolean;
  readOnly: boolean;
  /** Na aba do Assistente, o cabeçalho é o das abas, com o menu lateral. */
  tab?: boolean;
  onList: () => void;
  onNew: () => void;
  onMore: () => void;
}) {
  const actions = (
    <HeaderIcons
      items={
        isNew
          ? [{ icon: 'history', label: 'Conversas', onPress: onList }]
          : [
              { icon: 'pen-to-square', label: 'Nova conversa', hidden: readOnly, onPress: onNew },
              { icon: 'ellipsis-h', label: 'Opções da conversa', onPress: onMore },
            ]
      }
    />
  );
  if (tab) return <TabHeader title={title} actions={actions} />;
  return <Stack.Screen options={{ title, headerRight: () => actions }} />;
});
