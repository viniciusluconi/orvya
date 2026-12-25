import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { ICON_PATHS } from '@orvya/ui/icon-paths';
import { colors, iconSize, iconStroke, useShade, type Color, type IconRole } from '@/theme';

/** Desenhos que só existem no app, na grade de 24 e com o traço do catálogo do web. */
const APP_ICONS = {
  /** Dois traços, o de baixo mais curto: o sinal de menu lateral dos apps de iPhone. */
  menu: { d: 'M4 8.5h16M4 15.5h10' },
  /** A seta do botão de voltar; assets/imagens/voltar.png é este mesmo desenho, para a barra do iPhone. */
  back: { d: 'M14.75 5.25 8 12l6.75 6.75' },
  /** A marca do Assistente em traço, sem os brilhos: a cabeça ocupa a grade como os outros desenhos. */
  assistant: {
    d: 'M21.62 12C21.5 13.49 21.26 16.28 20.81 17.61C20.69 17.97 20.53 18.31 20.27 18.58C19.38 19.49 17.54 19.54 16.34 19.66C13.32 19.98 10.33 19.97 7.31 19.65C6.43 19.56 5.51 19.48 4.66 19.21C4.2 19.06 3.76 18.83 3.44 18.45C2.26 17.01 2.16 9.72 2.34 7.7C2.41 6.82 2.61 5.92 3.37 5.38C4.28 4.72 5.56 4.63 6.64 4.48C10.19 3.99 13.72 3.99 17.27 4.47C18.22 4.6 19.22 4.7 20.12 5.07C20.52 5.23 20.89 5.47 21.16 5.82C22.07 6.99 21.75 10.5 21.62 12ZM7.82 9.43V11.49M10.69 9.43V11.49',
  },
};

export type IconName = keyof typeof ICON_PATHS | keyof typeof APP_ICONS;

interface Drawing {
  d: string;
  /** Só nas marcas preenchidas, que têm a própria caixa. */
  viewBox?: string;
  stroke?: true;
}

/** O desenho de um ícone, para quem o entrega ao sistema em vez de pôr na tela. */
export const drawingOf = (name: IconName): Drawing =>
  name in APP_ICONS ? APP_ICONS[name as keyof typeof APP_ICONS] : ICON_PATHS[name as keyof typeof ICON_PATHS];

const GRID = 24;
/** Uma marca preenche a própria caixa; na grade, os outros desenhos deixam uma folga em volta. */
const BRAND = 20 / GRID;

interface GlyphProps {
  name: IconName;
  color?: Color;
  style?: StyleProp<ViewStyle>;
  /** Só quando o ícone é a única informação; ao lado de um texto, fica fora da leitura. */
  label?: string;
}

/** Desenho num tamanho qualquer, para o que não é ícone da tela (a foto de uma pessoa, uma ilustração). */
export function Glyph({
  name,
  size,
  stroke = iconStroke.text,
  color = colors.action,
  style,
  label,
}: GlyphProps & {
  size: number;
  /** Espessura do traço em pontos, a mesma em qualquer tamanho de desenho. */
  stroke?: number;
}) {
  const paint = useShade()(color);
  const icon = drawingOf(name);
  const brand = name in ICON_PATHS && !icon.stroke;
  const side = brand ? size * BRAND : size;
  return (
    <View
      style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}
      accessible={!!label}
      accessibilityRole={label ? 'image' : undefined}
      accessibilityLabel={label}
      pointerEvents="none"
    >
      {/* Os desenhos do Lucide vêm recortados em 22 da grade de 24: a grade inteira não corta a ponta do traço. */}
      <Svg width={side} height={side} viewBox={brand ? icon.viewBox : `0 0 ${GRID} ${GRID}`}>
        <Path
          d={icon.d}
          fill={brand ? paint : 'none'}
          stroke={brand ? undefined : paint}
          strokeWidth={brand ? undefined : (stroke * GRID) / size}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

export interface IconProps extends GlyphProps {
  /** Papel do ícone, que dá o tamanho: `button`, sozinho num botão; `text`, ao lado de um texto; `small`, num metadado. */
  size?: IconRole;
}

/** Ícone da tela: tamanho pelo papel e traço igual em todos. O preto é o dos botões; o que só informa usa `muted`. */
export function Icon({ size = 'text', ...props }: IconProps) {
  return <Glyph {...props} size={iconSize[size]} stroke={iconStroke[size]} />;
}
