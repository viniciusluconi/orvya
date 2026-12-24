import { MenuView, type MenuComponentProps } from '@react-native-menu/menu';
import type { ComponentType, ReactNode } from 'react';
import type { ViewProps } from 'react-native';
import { menuGroups, SYMBOLS, type MenuAction } from './menuContent';

/** Os tipos da biblioteca não citam as propriedades de leitura em voz alta, que a parte nativa recebe como toda `View`. */
const System = MenuView as ComponentType<Omit<ViewProps, 'hitSlop'> & MenuComponentProps>;

export interface NativeMenuProps extends Omit<ViewProps, 'hitSlop'> {
  title?: string;
  /** Só as que aparecem. */
  actions: MenuAction[];
  hold: boolean;
  slop: number;
  children: ReactNode;
}

/** O menu do sistema. Só `Menu` usa este arquivo; no navegador, NativeMenu.web.tsx faz o papel. */
export function NativeMenu({ title, actions, hold, slop, ...props }: NativeMenuProps) {
  /** Pelo nome, e não pela posição: a lista pode mudar com o menu aberto, e a escolha é a do nome que a pessoa tocou. */
  const idOf = (action: MenuAction) => {
    const position = actions.slice(0, actions.indexOf(action)).filter(({ label }) => label === action.label);
    return `${action.label} ${position.length}`;
  };
  const itemOf = (action: MenuAction) => ({
    id: idOf(action),
    title: action.label,
    subtitle: action.description,
    image: action.icon && SYMBOLS[action.icon],
    state: action.selected ? ('on' as const) : ('off' as const),
    attributes: { destructive: action.destructive, disabled: action.disabled },
  });
  const groups = menuGroups(actions);
  return (
    <System
      {...props}
      // O toque é todo do menu: sem isto, uma linha em volta também responderia a ele.
      onStartShouldSetResponder={hold ? undefined : () => true}
      title={title}
      shouldOpenOnLongPress={hold}
      themeVariant="light"
      hitSlop={{ top: slop, bottom: slop, left: slop, right: slop }}
      actions={
        groups.length > 1
          ? groups.map((group, index) => ({
              id: `grupo ${index}`,
              title: '',
              displayInline: true,
              subactions: group.map(itemOf),
            }))
          : actions.map(itemOf)
      }
      onPressAction={({ nativeEvent }) =>
        actions.find((action) => idOf(action) === nativeEvent.event)?.onPress()
      }
    />
  );
}
