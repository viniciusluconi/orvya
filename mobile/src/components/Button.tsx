import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { haptics } from '@/lib/haptics';
import { colors, radius, size as sizes, space, type Color } from '@/theme';
import { GlassPressable, useOnGlass, type GlassTone } from './Glass';
import { Icon, type IconName } from './Icon';
import type { MenuContent } from './Menu';
import { PressScale } from './PressScale';
import { Text } from './Text';

/**
 * Botões em pílula de vidro: azul na ação principal, vermelho nas que destroem e sem cor nas demais. No vidro sem cor, o
 * ícone e o texto são sempre pretos, e brancos no tema escuro; no colorido, brancos. Só o que exclui ou encerra pode ter o
 * texto vermelho no vidro sem cor.
 */
export type ButtonVariant = 'primary' | 'neutral' | 'danger' | 'dangerSoft';

const VARIANTS: Record<ButtonVariant, { tone: GlassTone; color: Color }> = {
  primary: { tone: 'primary', color: colors.inverse },
  neutral: { tone: 'plain', color: colors.action },
  danger: { tone: 'danger', color: colors.inverse },
  /** Vidro branco com o texto vermelho (ex.: "Não é do escritório"). */
  dangerSoft: { tone: 'plain', color: colors.alert },
};

export interface ButtonProps {
  title: string;
  onPress?: () => void;
  /** Abre este menu do iPhone, no lugar de `onPress`. */
  menu?: MenuContent;
  variant?: ButtonVariant;
  /** `sm`, dentro de blocos e barras; `lg`, a ação da tela. */
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  /** Seta de lista suspensa à direita. */
  arrow?: boolean;
  loading?: boolean;
  disabled?: boolean;
  /** Ocupa a largura toda. */
  block?: boolean;
  /** Do tamanho do texto, no meio da coluna: ação de apoio, que sozinha não vira uma faixa. */
  hug?: boolean;
  /** Vibra de leve ao tocar. */
  haptic?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

const HEIGHT = { sm: sizes.small, md: sizes.control, lg: sizes.large } as const;
const INSET = { sm: space.md + 2, md: space.lg, lg: space.xl } as const;

export function Button({
  title,
  onPress,
  menu,
  variant = 'primary',
  size = 'md',
  icon,
  arrow,
  loading,
  disabled,
  block,
  hug,
  haptic,
  style,
  ...props
}: ButtonProps) {
  const { tone, color } = VARIANTS[variant];
  const off = disabled || loading;
  return (
    <GlassPressable
      {...props}
      tone={tone}
      height={HEIGHT[size]}
      menu={menu}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={() => {
        if (haptic) haptics.tap();
        onPress?.();
      }}
      style={[block ? styles.block : hug && styles.hug, style]}
      contentStyle={[styles.button, { paddingHorizontal: INSET[size] }]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <>
          {icon && <Icon name={icon} color={color} />}
          <Text
            variant={size === 'lg' ? 'heading' : 'medium'}
            style={[styles.title, { color }]}
            numberOfLines={1}
          >
            {title}
          </Text>
          {arrow && <Icon name="angle-down" size="small" color={color} />}
        </>
      )}
    </GlassPressable>
  );
}

/** Fileira de botões que quebra de linha quando falta espaço. */
export function ButtonRow({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

export interface IconButtonProps {
  icon: IconName;
  /** Nome da ação, lido pelo VoiceOver: o botão só tem o ícone. */
  label: string;
  onPress?: () => void;
  /** Abre este menu do iPhone, no lugar de `onPress`. */
  menu?: MenuContent;
  /** `plain`, sem vidro: para o que faz parte de um campo ou de um texto, como o X que limpa e o copiar de uma resposta. */
  variant?: 'glass' | 'plain';
  /** Dentro de um bloco ou de uma linha, ao lado dos botões pequenos. */
  small?: boolean;
  /** Resposta de um instante ao toque, como o "copiado" em verde. */
  done?: boolean;
  disabled?: boolean;
  loading?: boolean;
  selected?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Botão redondo de vidro, só com o ícone. O ícone é preto e tem o mesmo tamanho em todos: no cabeçalho, no meio da tela e
 * na barra de abas; menor, só dentro de blocos e campos.
 */
export function IconButton({
  icon,
  label,
  onPress,
  menu,
  variant = 'glass',
  small,
  done,
  disabled,
  loading,
  selected,
  testID,
  style,
}: IconButtonProps) {
  const onGlass = useOnGlass();
  const color = done ? colors.done : colors.action;
  const side = small ? sizes.small : onGlass && variant === 'glass' ? sizes.touch : sizes.control;
  const square = { width: side, height: side };
  const off = !!(disabled || loading);
  const common = {
    testID,
    accessibilityRole: 'button',
    accessibilityLabel: label,
    accessibilityState: { disabled: off, busy: !!loading, selected },
    disabled: off,
    onPress,
    children: loading ? (
      <ActivityIndicator size="small" color={color} />
    ) : (
      <Icon name={icon} size={small || variant === 'plain' ? 'text' : 'button'} color={color} />
    ),
  } as const;
  if (variant === 'plain')
    return (
      <PressScale
        {...common}
        to={0.88}
        hitSlop={(sizes.touch - side) / 2}
        style={[styles.icon, square, disabled && styles.disabled, style]}
        pressedStyle={{ backgroundColor: colors.neutralPressed }}
      />
    );
  return <GlassPressable {...common} menu={menu} height={side} selected={selected} style={[square, style]} />;
}

const styles = StyleSheet.create({
  button: { flexDirection: 'row', gap: space.sm - 2, paddingVertical: 6 },
  title: { flexShrink: 1 },
  block: { alignSelf: 'stretch' },
  hug: { alignSelf: 'center' },
  disabled: { opacity: 0.5 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  icon: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
});
