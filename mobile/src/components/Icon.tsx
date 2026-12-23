import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { ICON_PATHS, type IconName } from '@orvya/ui/icon-paths';
import { colors } from '@/theme';

export type { IconName };

export interface IconProps {
  name: IconName;
  /** Lado da caixa. Como no web, a partir de 20 o desenho tem 2 de folga em volta. */
  size?: number;
  color?: string;
  strokeWidth?: number;
  style?: StyleProp<ViewStyle>;
  /** Só quando o ícone é a única informação; ao lado de um texto, fica fora da leitura. */
  label?: string;
}

/** Ícone do catálogo do web (packages/ui/src/icon-paths.ts), com o mesmo traço de 1,6. */
export function Icon({ name, size = 16, color = colors.text, strokeWidth, style, label }: IconProps) {
  const icon: { viewBox: string; d: string; stroke?: true } = ICON_PATHS[name];
  const drawing = (size >= 20 ? size - 4 : size) - (name.startsWith('angle-') ? 2 : 0);
  // Os desenhos do Lucide vêm recortados em 22 de uma grade de 24; a grade inteira evita cortar a ponta do traço.
  const cropped = icon.viewBox === '1 1 22 22';
  const side = cropped ? (drawing * 24) / 22 : drawing;
  return (
    <View
      style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}
      accessible={!!label}
      accessibilityRole={label ? 'image' : undefined}
      accessibilityLabel={label}
      pointerEvents="none"
    >
      <Svg width={side} height={side} viewBox={cropped ? '0 0 24 24' : icon.viewBox}>
        <Path
          d={icon.d}
          fill={icon.stroke ? 'none' : color}
          stroke={icon.stroke ? color : undefined}
          strokeWidth={icon.stroke ? (strokeWidth ?? (name === 'search-field' ? 2.4 : 1.6)) : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}
