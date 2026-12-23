import { BlurView } from 'expo-blur';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { colors, glassShadow, hairline } from '@/theme';

/** O vidro de verdade existe do iOS 26 em diante. Antes dele, um desfoque com contorno e sombra faz o papel. */
export const LIQUID_GLASS = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

/**
 * Superfície de vidro do iOS para o que flutua sobre a tela: barra de abas, botões da barra do alto e avisos. Não a use em
 * cartões, listas e formulários, que são o conteúdo e continuam brancos.
 */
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
        {children}
      </GlassView>
    );
  const { borderRadius, borderCurve } = StyleSheet.flatten(style) ?? {};
  return (
    <View {...props} style={[styles.plain, style]}>
      <BlurView
        intensity={80}
        tint="systemChromeMaterialLight"
        style={[StyleSheet.absoluteFill, styles.blur, { borderRadius, borderCurve }]}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  plain: { borderWidth: hairline, borderColor: colors.glassEdge, ...glassShadow },
  blur: { overflow: 'hidden' },
});
