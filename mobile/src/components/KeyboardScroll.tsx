import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { TextInput, useWindowDimensions, View } from 'react-native';
import {
  KeyboardAwareScrollView,
  KeyboardController,
  KeyboardEvents,
} from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { size, space, typography } from '@/theme';

/** Respiro entre o teclado e o que fica logo acima dele. */
const GAP = space.xxl;
/** Nome do campo, acima dele. */
const LABEL = typography.strong.lineHeight + space.sm;

interface Edges {
  top: number;
  bottom: number;
}

/**
 * Espaço a guardar entre a linha em que se escreve e o teclado para o fim do botão aparecer. Num campo de várias linhas,
 * vale a primeira. Quando os dois não cabem (tela baixa, letra grande), quem fica é o campo, com o nome dele.
 */
export function roomFor(field: Edges, button: Edges, visible: Edges, label: number): number {
  const line = Math.min(field.bottom, field.top + size.button);
  const wanted = button.bottom - line + GAP;
  const available = visible.bottom - visible.top - (line - field.top) - label;
  return Math.ceil(Math.max(GAP, Math.min(wanted, available)));
}

type ViewRef = ComponentRef<typeof View>;
const MainActionContext = createContext<{ button: RefObject<ViewRef | null>; follow: () => void } | null>(
  null,
);

/**
 * Tela que rola com o campo em uso sempre acima do teclado. Com um `MainAction` dentro dela, o botão principal também fica à
 * vista, medido no lugar em que está: a linha de erro, a letra grande e o que entra ou sai da tela já contam.
 */
export function KeyboardScroll({
  bottomOffset = GAP,
  children,
  ...props
}: Omit<ComponentProps<typeof KeyboardAwareScrollView>, 'ref' | 'onFocus'>) {
  const { height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ComponentRef<typeof KeyboardAwareScrollView>>(null);
  const button = useRef<ViewRef>(null);
  const [room, setRoom] = useState(0);

  const follow = () => {
    // A prévia no navegador não tem teclado na tela nem diz qual é o campo em uso.
    const field = TextInput.State.currentlyFocusedInput?.();
    if (!field || !button.current) return;
    const top = Math.max(insets.top, scroll.current?.getBoundingClientRect?.().top ?? 0);
    const visible = { top, bottom: height - KeyboardController.state().height };
    setRoom(
      roomFor(
        field.getBoundingClientRect(),
        button.current.getBoundingClientRect(),
        visible,
        LABEL * fontScale,
      ),
    );
  };
  const followKeyboard = useEffectEvent(follow);
  useEffect(() => {
    // O iPhone também avisa quando o teclado já está aberto e o campo em uso muda.
    const subscription = KeyboardEvents.addListener('keyboardWillShow', () => followKeyboard());
    return () => subscription.remove();
  }, []);

  return (
    <MainActionContext value={{ button, follow }}>
      <KeyboardAwareScrollView
        {...props}
        ref={scroll}
        bottomOffset={Math.max(bottomOffset, room)}
        // Num campo de várias linhas, o foco chega depois do teclado.
        onFocus={follow}
      >
        {children}
      </KeyboardAwareScrollView>
    </MainActionContext>
  );
}

/** Botão principal de um formulário sem barra fixa: com o teclado aberto, continua à vista junto do campo em uso. */
export function MainAction({ children }: { children: ReactNode }) {
  const main = use(MainActionContext);
  return (
    <View ref={main?.button} onLayout={main?.follow} collapsable={false}>
      {children}
    </View>
  );
}
