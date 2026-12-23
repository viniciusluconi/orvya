import { BlurView } from 'expo-blur';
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
import { alpha, colors, glassShadow, hairline, pillShadow } from '@/theme';
import { PressScale } from './PressScale';

/** O vidro de verdade existe do iOS 26 em diante. Antes dele, um desenho com contorno, brilho e sombra faz o papel. */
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

/** Superfície de vidro que flutua sobre a tela: a barra de abas e os grupos de botões do cabeçalho. */
export function Glass({
  interactive,
  style,
  children,
  ...props
}: Omit<ViewProps, 'style'> & {
  /** Responde ao toque com o brilho do sistema: só em volta de botões. */
  interactive?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  if (LIQUID_GLASS)
    return (
      <GlassView {...props} colorScheme="light" isInteractive={interactive} style={style}>
        <SystemGlass>{children}</SystemGlass>
      </GlassView>
    );
  const { borderRadius, borderCurve } = StyleSheet.flatten(style) ?? {};
  return (
    <View {...props} style={[styles.surface, style]}>
      <BlurView
        intensity={80}
        tint="systemChromeMaterialLight"
        style={[StyleSheet.absoluteFill, styles.blur, { borderRadius, borderCurve }]}
      />
      <SystemGlass>{children}</SystemGlass>
    </View>
  );
}

/** `plain`, vidro sem cor; `primary`, a ação principal; `danger`, a que destrói. */
export type GlassTone = 'plain' | 'primary' | 'danger';

const TINT: Record<GlassTone, string | undefined> = {
  plain: undefined,
  primary: colors.primary,
  danger: colors.danger,
};
const PRESSED: Record<GlassTone, ViewStyle> = {
  plain: { backgroundColor: colors.neutral },
  primary: { backgroundColor: colors.primaryPressed },
  danger: { backgroundColor: colors.dangerText },
};

export interface GlassPressableProps extends Omit<PressableProps, 'style' | 'children'> {
  tone?: GlassTone;
  /** Altura da pílula: dela vem o arredondamento. */
  height: number;
  selected?: boolean;
  /** Por fora do vidro: margens, largura e alinhamento. */
  style?: StyleProp<ViewStyle>;
  /** Por dentro: respiro e disposição do conteúdo. */
  contentStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}

/** Botão em pílula de vidro. Todo botão do app passa por aqui. */
export function GlassPressable({
  tone = 'plain',
  height,
  selected,
  disabled,
  style,
  contentStyle,
  children,
  ...props
}: GlassPressableProps) {
  const onGlass = useOnGlass();
  const drawn = use(Drawn);
  const shape = { minHeight: height, borderRadius: height / 2 };
  if (onGlass)
    return (
      <PressScale
        {...props}
        disabled={disabled}
        style={[shape, styles.content, contentStyle, disabled && styles.disabled, style]}
        pressedStyle={{ backgroundColor: colors.neutralPressed }}
      >
        {children}
      </PressScale>
    );
  if (LIQUID_GLASS && !drawn) {
    const tint = selected ? colors.primary200 : TINT[tone];
    return (
      // O toque fica por fora: a folga dele passa da borda, o que dentro do vidro não aconteceria.
      <Pressable {...props} disabled={disabled} style={[styles.centered, style]}>
        <GlassView
          colorScheme="light"
          isInteractive={!disabled}
          // O vidro não aceita transparência: apagado, ele perde a cor, e o conteúdo clareia.
          tintColor={tint && disabled ? alpha(tint, 0.45) : tint}
          // Sem `flexGrow`: num botão de altura livre, o iPhone o esticaria até o fim da tela.
          style={[shape, styles.centered]}
        >
          <View style={[styles.content, contentStyle, disabled && styles.disabled]}>{children}</View>
        </GlassView>
      </Pressable>
    );
  }
  return (
    <PressScale
      {...props}
      disabled={disabled}
      style={[
        shape,
        styles.content,
        styles[tone],
        selected && styles.selected,
        contentStyle,
        disabled && styles.disabled,
        style,
      ]}
      pressedStyle={PRESSED[tone]}
    >
      {children}
    </PressScale>
  );
}

/** Vidro colorido desenhado: brilho na borda de cima e uma sombra na mesma cor. */
export const gloss = (color: string) => ({
  borderWidth: hairline,
  borderColor: alpha(color, 0.5),
  backgroundColor: color,
  boxShadow: `inset 0px 1px 1px ${alpha(colors.inverse, 0.35)}, 0px 4px 12px ${alpha(color, 0.25)}`,
});

const styles = StyleSheet.create({
  surface: { borderWidth: hairline, borderColor: colors.glassEdge, ...glassShadow },
  blur: { overflow: 'hidden' },
  content: { alignItems: 'center', justifyContent: 'center' },
  centered: { justifyContent: 'center' },
  plain: {
    borderWidth: hairline,
    borderColor: colors.glassEdge,
    backgroundColor: colors.background,
    ...pillShadow,
  },
  primary: gloss(colors.primary),
  danger: gloss(colors.danger),
  selected: { backgroundColor: colors.primary100 },
  disabled: { opacity: 0.5 },
});
