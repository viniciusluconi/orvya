import type { MenuComponentProps } from '@react-native-menu/menu';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

/**
 * O menu do iPhone é desenhado pelo sistema, fora da tela do React. Nos testes, abrir um menu (tocar no botão ou segurar a
 * linha) mostra as opções como textos que se tocam; quem prefere responder de uma vez combina antes com `onMenu`.
 */
export interface OpenedMenu {
  title?: string;
  /** Nomes das opções, na ordem. */
  options: string[];
  destructive: string[];
  disabled: string[];
  /** A opção em vigor, numa escolha. */
  selected?: string;
}

/** Menus abertos neste teste, na ordem. */
export const openedMenus: OpenedMenu[] = [];

type Answer = (menu: OpenedMenu, choose: (index: number) => void) => void;
let answer: Answer | null = null;

/** Responde a todo menu que se abrir. `choose` recebe a posição da opção; fora da lista, fecha sem escolher. */
export function onMenu(next: Answer) {
  answer = next;
}

/** Escolhe `labels`, um por menu aberto, na ordem; acabou a lista, fecha sem escolher. Devolve os menus abertos. */
export function chooseFromMenus(...labels: string[]) {
  const waiting = [...labels];
  onMenu(({ options }, choose) => {
    const wanted = waiting.shift();
    if (wanted === undefined) return;
    const index = options.indexOf(wanted);
    if (index < 0) throw new Error(`O menu não tem "${wanted}": ${options.join(', ')}`);
    choose(index);
  });
  return openedMenus;
}

export function resetMenus() {
  answer = null;
  openedMenus.length = 0;
}

export function MenuView({
  actions,
  title,
  onPressAction,
  shouldOpenOnLongPress,
  themeVariant: _themeVariant,
  hitSlop: _hitSlop,
  children,
  ...props
}: MenuComponentProps) {
  const [open, setOpen] = useState(false);
  // Como no iPhone: o menu aberto mostra as opções de quando abriu, e quem responde ao toque é a tela de agora.
  const respond = useRef(onPressAction);
  useEffect(() => {
    respond.current = onPressAction;
  });
  // Os grupos só mudam o desenho: para quem escolhe, as opções são uma lista só.
  const visible = actions
    .flatMap((action) => (action.subactions?.length ? action.subactions : [action]))
    .filter(({ attributes }) => !attributes?.hidden);
  const choose = (index: number) => {
    const action = visible[index];
    if (action && !action.attributes?.disabled)
      respond.current?.({ nativeEvent: { event: action.id ?? action.title } });
  };
  const show = () => {
    const menu = {
      title,
      options: visible.map((action) => action.title),
      destructive: visible.filter((action) => action.attributes?.destructive).map((action) => action.title),
      disabled: visible.filter((action) => action.attributes?.disabled).map((action) => action.title),
      selected: visible.find((action) => action.state === 'on')?.title,
    };
    openedMenus.push(menu);
    if (answer) answer(menu, choose);
    else setOpen(true);
  };
  return (
    <View
      {...props}
      onStartShouldSetResponder={() => true}
      {...(shouldOpenOnLongPress ? { onLongPress: show } : { onPress: show })}
    >
      {children}
      {open &&
        visible.map((action, index) => (
          <Text
            key={action.id}
            role="menuitem"
            accessibilityState={{
              disabled: action.attributes?.disabled,
              checked: action.state === 'on',
            }}
            onPress={() => {
              setOpen(false);
              choose(index);
            }}
          >
            {action.title}
          </Text>
        ))}
    </View>
  );
}
