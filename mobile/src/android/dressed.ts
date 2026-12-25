import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { Stack, Tabs } from 'expo-router';
import { createElement, type ComponentType, type ElementType } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type PressableProps,
  type RefreshControlProps,
  type SwitchProps,
  type TextInputProps,
  type TextProps,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import {
  KeyboardAvoidingView,
  KeyboardAwareScrollView,
  KeyboardChatScrollView,
  KeyboardStickyView,
} from 'react-native-keyboard-controller';
import Animated from 'react-native-reanimated';
import { alpha, colors, type Color } from '@/theme';
import { oldBold } from '@/theme/oldWeight';
import { useScheme } from '@/theme/scheme';
import { paint, paintProps } from './paint';

/**
 * Os componentes das bibliotecas, do jeito que o app os usa no Android: com as cores do tema de agora, a letra do app e o que
 * o iPhone já faz sozinho. As telas não sabem disto: `jsxRuntime.ts` põe um no lugar do outro na montagem do Android, e, na
 * troca de tema, só a pintura muda. Nada é montado de novo, e o que foi digitado continua no lugar.
 */
type AnyProps = Record<string, unknown>;

function dress<P extends object>(component: ComponentType<P>, adapt?: (props: P) => P) {
  const Dressed = (props: P) => {
    const scheme = useScheme();
    return createElement(component, paintProps(adapt ? adapt(props) : props, scheme));
  };
  Dressed.displayName = `Android(${component.displayName ?? component.name ?? 'Componente'})`;
  return Dressed;
}

const base = StyleSheet.create({
  // Um pouco mais juntas, as letras da Inter ficam com a largura das do iPhone.
  text: { fontFamily: 'Inter', includeFontPadding: false, letterSpacing: -0.15 },
  input: { fontFamily: 'Inter', includeFontPadding: false, letterSpacing: -0.15, padding: 0 },
  /** Na Inter, os algarismos de largura igual também alargam o hífen: "E-mail" viraria "E - mail". */
  figures: { fontVariant: [] },
  bold: oldBold,
  single: { textAlignVertical: 'center' },
  multiline: { textAlignVertical: 'top' },
});

/** Antes do Android 9, uma letra é normal ou negrito: o seminegrito dos títulos sairia normal. */
const OLD = Number(Platform.Version) < 28;
const boldOf = (style: TextProps['style']) =>
  OLD && Number(StyleSheet.flatten(style)?.fontWeight) >= 600 && base.bold;

const adaptText = (props: TextProps): TextProps => ({
  ...props,
  style: [base.text, props.style, base.figures, boldOf(props.style)],
});

/** O Android pinta o trecho selecionado com a cor inteira: ela vai para o cursor, e a seleção fica clara. */
const adaptInput = (props: TextInputProps): TextInputProps => {
  const color = props.selectionColor as Color | undefined;
  return {
    ...props,
    ...(color && { cursorColor: color, selectionHandleColor: color, selectionColor: alpha(color, 0.3) }),
    style: [base.input, props.multiline ? base.multiline : base.single, props.style],
  };
};

/** Botão de uma tela sem resposta própria ao toque ganha a onda do Android. Quem não a quer passa `android_ripple` vazio. */
const adaptPressable = (props: PressableProps): PressableProps =>
  props.accessibilityRole === 'button' && !('android_ripple' in props)
    ? { ...props, android_ripple: RIPPLE }
    : props;
const RIPPLE = { color: colors.pressed, foreground: true };

const adaptRefresh = (props: RefreshControlProps): RefreshControlProps => ({
  ...props,
  colors: props.tintColor ? [props.tintColor] : undefined,
  progressBackgroundColor: colors.raised,
});

const adaptSwitch = (props: SwitchProps): SwitchProps => ({ thumbColor: colors.inverse, ...props });

/** Navegadores: as cores vêm dentro das opções, que podem ser uma função. */
function dressNavigator(navigator: ElementType) {
  const Dressed = ({ screenOptions, ...props }: AnyProps) => {
    const scheme = useScheme();
    return createElement(navigator, {
      ...props,
      screenOptions:
        typeof screenOptions === 'function'
          ? (...args: unknown[]) => paint(screenOptions(...args), scheme)
          : paint(screenOptions, scheme),
    });
  };
  return Dressed;
}

/**
 * Opções que uma tela muda em si mesma. O fundo do conteúdo já é o da `Page`: por fora dela, ele taparia o que fica atrás de
 * uma folha.
 */
const ScreenOptions = ({ options, ...props }: { options?: AnyProps }) => {
  const scheme = useScheme();
  const { contentStyle: _contentStyle, ...rest } = options ?? {};
  return createElement(Stack.Screen, { ...props, options: paint(rest, scheme) });
};

const any = (component: unknown) => component as ComponentType<AnyProps>;

const plain = [
  View,
  ScrollView,
  FlatList,
  SectionList,
  ActivityIndicator,
  Animated.View,
  Image,
  BlurView,
  GestureHandlerRootView,
  KeyboardAvoidingView,
  KeyboardAwareScrollView,
  KeyboardChatScrollView,
  KeyboardStickyView,
  ReanimatedSwipeable,
];

const wardrobe = new Map<unknown, unknown>([
  ...plain.map((component): [unknown, unknown] => [component, dress(any(component))]),
  [Text, dress(any(Text), adaptText as never)],
  [TextInput, dress(any(TextInput), adaptInput as never)],
  [Pressable, dress(any(Pressable), adaptPressable as never)],
  [RefreshControl, dress(any(RefreshControl), adaptRefresh as never)],
  [Switch, dress(any(Switch), adaptSwitch as never)],
  [Stack, dressNavigator(Stack)],
  [Tabs, dressNavigator(Tabs)],
]);

/** O componente a desenhar no lugar de `type`. */
export function dressed(type: ElementType, props: object): ElementType {
  // Com nome, é a declaração de uma tela, que o navegador reconhece pelo tipo; sem ele, uma tela mudando as próprias opções.
  if (type === Stack.Screen) return 'name' in props ? type : (ScreenOptions as ElementType);
  return (wardrobe.get(type) as ElementType | undefined) ?? type;
}
