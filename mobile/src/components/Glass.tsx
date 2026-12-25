import { isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { createContext, use, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import {
  alpha,
  colors,
  glassShadow,
  hairline,
  layers,
  pillShadow,
  SETTINGS_LOOK,
  size,
  useScheme,
  type Color,
} from '@/theme';
import { Blur } from './Blur';
import { Menu, type MenuContent } from './Menu';
import { PressScale } from './PressScale';
import { useOnBlock } from './Surface';

/**
 * Do iOS 26 em diante, o próprio sistema põe os botões da barra das telas num vidro. É o único vidro de verdade do app: o que o
 * app desenha é branco sólido, porque o vidro branco do sistema não fica, no aparelho, no mesmo branco dos blocos.
 */
export const LIQUID_GLASS = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

/** Já em cima de um vidro, um botão não desenha outro. */
const OnGlass = createContext(false);
export const useOnGlass = () => use(OnGlass);

/** Para as barras em que o próprio iOS põe os botões no vidro. */
export const SystemGlass = ({ children }: { children: ReactNode }) => (
  <OnGlass value={true}>{children}</OnGlass>
);

/**
 * Superfície que flutua sobre a tela: a barra de abas, as seções, a pesquisa, a caixa de mensagem e os grupos de botões do
 * cabeçalho. No iPhone, no mesmo branco dos blocos; no Android, no tom da marca.
 */
export function Glass({
  inline,
  style,
  children,
  ...props
}: Omit<ViewProps, 'style'> & {
  /** No meio do conteúdo, como a pesquisa das listas: a sombra é curta, para não escurecer o que vem embaixo. */
  inline?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const tint = useBlurTint();
  const { borderRadius, borderCurve } = StyleSheet.flatten(style) ?? {};
  if (SETTINGS_LOOK)
    return (
      <View {...props} style={[styles.surface, styles.solid, inline && styles.inline, style]}>
        <SystemGlass>{children}</SystemGlass>
      </View>
    );
  return (
    <View {...props} style={[styles.surface, inline && pillShadow, style]}>
      <Blur
        intensity={80}
        tint={tint}
        style={[StyleSheet.absoluteFill, styles.blur, { borderRadius, borderCurve }]}
      >
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.glass }]} />
      </Blur>
      <SystemGlass>{children}</SystemGlass>
    </View>
  );
}

/** Só o fundo de uma folha: o conteúdo fica por cima. No iPhone, a cor das telas, para os campos se destacarem igual. */
export function GlassBackdrop({ style }: { style?: StyleProp<ViewStyle> }) {
  const tint = useBlurTint();
  const look = [StyleSheet.absoluteFill, style];
  if (SETTINGS_LOOK) return <View style={[look, { backgroundColor: colors.background }]} />;
  return (
    <Blur intensity={90} tint={tint} style={[look, styles.blur]}>
      <View style={[StyleSheet.absoluteFill, styles.veil]} />
    </Blur>
  );
}

/** O material das barras do iPhone, no tema de agora. */
const useBlurTint = () => (useScheme() === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight');

/** `plain`, branco; `primary`, a ação principal; `danger`, a que destrói. */
export type GlassTone = 'plain' | 'primary' | 'danger';

const PRESSED: Record<GlassTone, ViewStyle> = {
  plain: { backgroundColor: colors.pillPressed },
  primary: { backgroundColor: colors.primaryPressed },
  danger: { backgroundColor: colors.dangerPressed },
};

export interface GlassPressableProps extends Omit<PressableProps, 'style' | 'children' | 'hitSlop'> {
  tone?: GlassTone;
  /** Altura da pílula: dela vem o arredondamento. */
  height: number;
  selected?: boolean;
  /** Abre este menu do iPhone, no lugar de `onPress`. */
  menu?: MenuContent;
  /** Por fora do vidro: margens, largura e alinhamento. */
  style?: StyleProp<ViewStyle>;
  /** Por dentro: respiro e disposição do conteúdo. */
  contentStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}

/** Botão em pílula. Todo botão do app passa por aqui, com a área de toque de 44 completada em volta. */
export function GlassPressable({
  tone = 'plain',
  height,
  selected,
  menu,
  disabled,
  style,
  contentStyle,
  children,
  ...props
}: GlassPressableProps) {
  const onGlass = useOnGlass();
  const flat = useOnBlock() && !onGlass;
  const shape = { minHeight: height, borderRadius: height / 2 };
  const slop = Math.max(0, (size.touch - height) / 2);
  const look = [
    shape,
    styles.content,
    // Em cima de outra superfície, o botão branco é só o ícone; o colorido continua colorido.
    (!onGlass || tone !== 'plain') && styles[tone],
    flat && tone === 'plain' && styles.flat,
    !onGlass && selected && styles.selected,
    contentStyle,
    disabled && styles.disabled,
  ];
  if (menu)
    return (
      <Menu
        menu={menu}
        disabled={!!disabled}
        busy={props.accessibilityState?.busy}
        slop={slop}
        accessibilityLabel={props.accessibilityLabel}
        accessibilityHint={props.accessibilityHint}
        accessibilityValue={props.accessibilityValue}
        testID={props.testID}
        style={[styles.centered, style]}
      >
        <View style={look}>{children}</View>
      </Menu>
    );
  return (
    <PressScale
      {...props}
      hitSlop={slop}
      disabled={disabled}
      style={[look, style]}
      pressedStyle={
        (onGlass || flat) && tone === 'plain' ? { backgroundColor: colors.neutralPressed } : PRESSED[tone]
      }
    >
      {children}
    </PressScale>
  );
}

/** Botão colorido desenhado: liso no iPhone, como os do sistema; no Android, com brilho na borda e uma sombra na mesma cor. */
export const gloss = (color: Color): ViewStyle =>
  SETTINGS_LOOK
    ? { backgroundColor: color }
    : {
        borderWidth: hairline,
        borderColor: alpha(color, 0.5),
        backgroundColor: color,
        boxShadow: [
          { inset: true, offsetX: 0, offsetY: 1, blurRadius: 1, color: alpha(colors.inverse, 0.35) },
          { offsetX: 0, offsetY: 3, blurRadius: 10, color: alpha(color, 0.2) },
        ],
      };

const styles = StyleSheet.create({
  surface: { borderWidth: hairline, borderColor: colors.glassEdge, ...glassShadow },
  // O branco dos blocos, para nada na tela ter outro tom.
  solid: { backgroundColor: layers.white[1] },
  inline: { borderWidth: 0, ...pillShadow },
  // Atrás de tudo o que está no vidro, também na prévia do navegador.
  blur: { overflow: 'hidden', zIndex: -1 },
  veil: { backgroundColor: colors.veil },
  content: { alignItems: 'center', justifyContent: 'center' },
  centered: { justifyContent: 'center' },
  plain: SETTINGS_LOOK
    ? { backgroundColor: layers.white[1] }
    : {
        borderWidth: hairline,
        borderColor: colors.glassEdge,
        backgroundColor: colors.pill,
        ...pillShadow,
      },
  flat: { backgroundColor: colors.neutral },
  primary: gloss(colors.primary),
  danger: gloss(colors.danger),
  selected: { backgroundColor: colors.primary100 },
  disabled: { opacity: 0.5 },
});
