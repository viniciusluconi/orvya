import { Stack } from 'expo-router';
import { memo, useEffect, useMemo, useRef } from 'react';
import { HeaderIcons } from '@/components/Header';
import { visibleActions, type MenuAction, type MenuContent } from '@/components/Menu';
import { TabHeader } from '@/components/Screen';

/**
 * Título e botões da barra do alto. Fica fora da conversa para a barra do iPhone não ser refeita a cada trecho de resposta
 * que chega: quem usa passa funções que não mudam e o menu de `useSteadyMenu`.
 */
export const ConversationBar = memo(function ConversationBar({
  title,
  isNew,
  readOnly,
  tab,
  onList,
  onNew,
  menu,
}: {
  title: string;
  /** Conversa ainda em branco: só a lista das outras interessa. */
  isNew: boolean;
  readOnly: boolean;
  /** Na aba do Assistente, o cabeçalho é o das abas, com o menu lateral. */
  tab?: boolean;
  onList: () => void;
  onNew: () => void;
  /** Opções da conversa aberta. */
  menu: MenuContent;
}) {
  const actions = (
    <HeaderIcons
      items={
        isNew
          ? [{ icon: 'history', label: 'Conversas', onPress: onList }]
          : [
              { icon: 'comment-plus', label: 'Nova conversa', hidden: readOnly, onPress: onNew },
              { icon: 'ellipsis-h', label: 'Opções da conversa', menu },
            ]
      }
    />
  );
  if (tab) return <TabHeader title={title} actions={actions} />;
  return <Stack.Screen options={{ title, headerRight: () => actions }} />;
});

/** O mesmo menu enquanto o que se vê nele for igual; cada opção chama sempre a ação mais nova. */
export function useSteadyMenu(menu: MenuContent): MenuContent {
  const latest = useRef(menu);
  useEffect(() => {
    latest.current = menu;
  });
  // O texto deixa as funções de fora: sobra só o que aparece.
  const look = JSON.stringify({ title: menu.title, actions: visibleActions(menu) });
  return useMemo(() => {
    const { title, actions } = JSON.parse(look) as MenuContent;
    return {
      title,
      actions: actions.map((action, index): MenuAction => ({
        ...action,
        onPress: () => visibleActions(latest.current)[index]?.onPress(),
      })),
    };
  }, [look]);
}
