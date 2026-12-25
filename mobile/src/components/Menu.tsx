import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { visibleActions, type MenuContent } from './menuContent';
import { NativeMenu } from './NativeMenu';

export {
  spokenActions,
  visibleActions,
  type MenuAction,
  type MenuContent,
  type MenuIcon,
} from './menuContent';

export interface MenuProps {
  menu: MenuContent;
  /** `hold`: abre ao segurar, com a linha em destaque; o toque continua sendo de quem está dentro. */
  trigger?: 'tap' | 'hold';
  /** O botão, só desenhado: no toque, quem responde é o menu. */
  children: ReactNode;
  disabled?: boolean;
  /** Folga de toque em volta do botão. */
  slop?: number;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityValue?: { text?: string };
  busy?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Menu suspenso do próprio iPhone (`UIMenu`), que sai do botão. É o de todas as listas suspensas do app: ações, filtros
 * curtos e escolhas com até uma dúzia de opções. Sem nenhuma ação visível, o que está dentro continua, sem menu.
 */
export function Menu({
  menu,
  trigger = 'tap',
  children,
  disabled,
  slop = 0,
  busy,
  testID,
  style,
  ...spoken
}: MenuProps) {
  const actions = visibleActions(menu);
  const off = disabled || !actions.length;
  const hold = trigger === 'hold';
  const button = hold
    ? null
    : ({
        ...spoken,
        accessible: true,
        accessibilityRole: 'button',
        accessibilityState: { disabled: off, busy: !!busy },
      } as const);
  if (off)
    return (
      <View {...button} testID={testID} style={style}>
        {children}
      </View>
    );
  return (
    <NativeMenu
      {...button}
      title={menu.title}
      actions={actions}
      hold={hold}
      slop={slop}
      testID={testID}
      style={style}
    >
      {children}
    </NativeMenu>
  );
}
