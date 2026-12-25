import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { createContext, use, type ReactNode } from 'react';
import {
  Pressable,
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
  pillShadow,
  SETTINGS_LOOK,
  size,
  useScheme,
  useShade,
  type Color,
} from '@/theme';
import { Blur } from './Blur';
import { Menu, type MenuContent } from './Menu';
import { PressScale } from './PressScale';
import { useOnBlock } from './Surface';

/** O vidro de verdade existe do iOS 26 em diante. Antes dele, um desenho com brilho e sombra faz o papel. */
export const LIQUID_GLASS = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

/** Já em cima de um vidro, um botão não desenha outro. */
const OnGlass = createContext(false);
export const useOnGlass = () => use(OnGlass);

/** Para as barras em que o próprio iOS põe os botões no vidro. */
export const SystemGlass = ({ children }: { children: ReactNode }) => (
  <OnGlass value={true}>{children}</OnGlass>
);

/** Nas listas longas, a pílula é só desenhada: dezenas de vidros de verdade pesariam na rolagem. */
const Drawn = createContext(false);
export const DrawnGlass = ({ children }: { children: ReactNode }) => <Drawn value={true}>{children}</Drawn>;

/**
 * Superfície de vidro no tom do app, branco no claro e grafite no escuro, que flutua sobre a tela: a barra de abas, as seções,
 * a pesquisa, a caixa de mensagem e os grupos de botões do cabeçalho.
 */
export function Glass({
  interactive,
  inline,
  style,
  children,
  ...props
}: Omit<ViewProps, 'style'> & {
  /** Responde ao toque com o brilho do sistema: só em volta de botões. */
  interactive?: boolean;
  /** No meio do conteúdo, como a pesquisa das listas: a sombra é curta, para não escurecer o que vem embaixo. */
  inline?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const shade = useShade();
  const tint = useBlurTint();
  if (LIQUID_GLASS)
    return (
      <GlassView {...props} isInteractive={interactive} tintColor={shade(colors.glass)} style={style}>
        <SystemGlass>{children}</SystemGlass>
      </GlassView>
    );
  const { borderRadius, borderCurve } = StyleSheet.flatten(style) ?? {};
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

/**
 * Só o fundo de vidro, para uma folha: o conteúdo fica por cima, e os botões dela continuam com o próprio vidro. O véu
 * segura as cores fortes de trás: o botão azul de um formulário brilharia no meio da folha.
 */
export function GlassBackdrop({ style }: { style?: StyleProp<ViewStyle> }) {
  const shade = useShade();
  const tint = useBlurTint();
  const look = [StyleSheet.absoluteFill, style];
  if (LIQUID_GLASS) {
    const { borderRadius, borderCurve } = StyleSheet.flatten(style) ?? {};
    return (
      <GlassView tintColor={shade(colors.glass)} style={look}>
        <View style={[StyleSheet.absoluteFill, styles.veil, { borderRadius, borderCurve }]} />
      </GlassView>
    );
  }
  return (
    <Blur intensity={90} tint={tint} style={[look, styles.blur]}>
      <View style={[StyleSheet.absoluteFill, styles.veil]} />
    </Blur>
  );
}

/** O material das barras do iPhone, no tema de agora. */
const useBlurTint = () => (useScheme() === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight');

/** `plain`, vidro branco; `primary`, a ação principal; `danger`, a que destrói. */
export type GlassTone = 'plain' | 'primary' | 'danger';

const TINT: Record<GlassTone, Color> = {
  plain: colors.glass,
  primary: colors.primary,
  danger: colors.danger,
};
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

/** Botão em pílula de vidro. Todo botão do app passa por aqui, com a área de toque de 44 completada em volta. */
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
  const shade = useShade();
  const drawn = use(Drawn);
  const flat = useOnBlock() && !onGlass;
  const shape = { minHeight: height, borderRadius: height / 2 };
  const slop = Math.max(0, (size.touch - height) / 2);
  // O vidro do iOS é do que flutua: dentro de um bloco, o botão é liso.
  const real = LIQUID_GLASS && !drawn && !onGlass && !flat;
  const look = [
    shape,
    styles.content,
    // Em cima de um vidro, o botão branco é só o ícone; o colorido continua colorido.
    (!onGlass || tone !== 'plain') && styles[tone],
    flat && tone === 'plain' && styles.flat,
    !onGlass && selected && styles.selected,
    contentStyle,
    disabled && styles.disabled,
  ];
  /** O vidro do iOS 26, sem o toque, que fica por fora: a folga dele passa da borda, o que dentro não aconteceria. */
  const glass = real && (
    <GlassView
      isInteractive={!disabled && !menu}
      // O vidro não aceita transparência: apagado, ele perde a cor, e o conteúdo clareia.
      tintColor={shade(tintOf(selected ? colors.primary200 : TINT[tone], tone, disabled))}
      // Sem `flexGrow`: num botão de altura livre, o iPhone o esticaria até o fim da tela.
      style={[shape, styles.centered]}
    >
      <View style={[styles.content, contentStyle, disabled && styles.disabled]}>{children}</View>
    </GlassView>
  );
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
        {glass || <View style={look}>{children}</View>}
      </Menu>
    );
  if (glass)
    return (
      <Pressable {...props} hitSlop={slop} disabled={disabled} style={[styles.centered, style]}>
        {glass}
      </Pressable>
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

/** Apagado, o vidro colorido clareia; o branco continua branco. */
const tintOf = (color: Color, tone: GlassTone, disabled?: boolean | null) =>
  disabled && tone !== 'plain' ? alpha(color, 0.45) : color;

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
  // Atrás de tudo o que está no vidro, também na prévia do navegador.
  blur: { overflow: 'hidden', zIndex: -1 },
  veil: { backgroundColor: colors.veil },
  content: { alignItems: 'center', justifyContent: 'center' },
  centered: { justifyContent: 'center' },
  plain: {
    borderWidth: hairline,
    borderColor: colors.glassEdge,
    backgroundColor: colors.pill,
    ...pillShadow,
  },
  flat: { borderWidth: 0, backgroundColor: colors.neutral },
  primary: gloss(colors.primary),
  danger: gloss(colors.danger),
  selected: { backgroundColor: colors.primary100 },
  disabled: { opacity: 0.5 },
});
