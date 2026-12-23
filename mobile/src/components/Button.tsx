import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { haptics } from '@/lib/haptics';
import { colors, radius, size as sizes, space } from '@/theme';
import { GlassPressable, type GlassTone } from './Glass';
import { Icon, type IconName } from './Icon';
import { PressScale } from './PressScale';
import { Text } from './Text';

/**
 * Botões em pílula de vidro: azul na ação principal, vermelho nas que destroem e sem cor nas demais, com o texto na cor do
 * papel de cada uma.
 */
export type ButtonVariant = 'primary' | 'neutral' | 'danger' | 'dangerSoft' | 'link';

const VARIANTS: Record<ButtonVariant, { tone: GlassTone; text: string }> = {
  primary: { tone: 'primary', text: colors.inverse },
  neutral: { tone: 'plain', text: colors.text },
  danger: { tone: 'danger', text: colors.inverse },
  /** Sem cor, com o texto vermelho (ex.: "Não é do escritório"). */
  dangerSoft: { tone: 'plain', text: colors.danger },
  /** Sem cor, com o texto azul: ação de apoio, como "Selecionar". */
  link: { tone: 'plain', text: colors.primary },
};

export interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  /** `sm`, dentro de cartões e barras; `lg`, a ação da tela. */
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  /** Seta de menu à direita. */
  menu?: boolean;
  loading?: boolean;
  disabled?: boolean;
  /** Ocupa a largura toda. */
  block?: boolean;
  /** Vibra de leve ao tocar. */
  haptic?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

const HEIGHT = { sm: 32, md: sizes.control, lg: 48 } as const;

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  menu,
  loading,
  disabled,
  block,
  haptic,
  style,
  ...props
}: ButtonProps) {
  const look = VARIANTS[variant];
  const height = HEIGHT[size];
  const off = disabled || loading;
  return (
    <GlassPressable
      {...props}
      tone={look.tone}
      height={height}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      hitSlop={{ top: (sizes.touch - height) / 2, bottom: (sizes.touch - height) / 2 }}
      onPress={() => {
        if (haptic) haptics.tap();
        onPress();
      }}
      style={[block ? styles.block : variant === 'link' && styles.hug, style]}
      contentStyle={[styles.button, { paddingHorizontal: size === 'sm' ? space.md + 2 : space.xl }]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={look.text} />
      ) : (
        <>
          {icon && <Icon name={icon} size={16} color={look.text} />}
          <Text
            variant={size === 'lg' ? 'strong' : 'body'}
            style={[{ color: look.text }, size === 'lg' && styles.large]}
            numberOfLines={1}
          >
            {title}
          </Text>
          {menu && <Icon name="angle-down" size={16} color={look.text} />}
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
  onPress: () => void;
  /** `plain`, sem vidro: só para o que faz parte de um campo, como o X que limpa. */
  variant?: 'glass' | 'plain' | 'primary';
  color?: string;
  size?: number;
  iconSize?: number;
  disabled?: boolean;
  loading?: boolean;
  selected?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** Botão redondo de vidro, só com o ícone (38, como no web, com área de toque de 44). */
export function IconButton({
  icon,
  label,
  onPress,
  variant = 'glass',
  color,
  size = sizes.control,
  iconSize = 20,
  disabled,
  loading,
  selected,
  testID,
  style,
}: IconButtonProps) {
  const tint = color ?? (variant === 'primary' ? colors.inverse : colors.icon);
  const common = {
    testID,
    accessibilityRole: 'button',
    accessibilityLabel: label,
    accessibilityState: { disabled: !!(disabled || loading), busy: !!loading, selected },
    disabled: disabled || loading,
    hitSlop: Math.max(0, (sizes.touch - size) / 2),
    onPress,
    children: loading ? (
      <ActivityIndicator size="small" color={tint} />
    ) : (
      <Icon name={icon} size={iconSize} color={tint} />
    ),
  } as const;
  const square = { width: size, height: size };
  if (variant === 'plain')
    return (
      <PressScale
        {...common}
        to={0.88}
        style={[styles.icon, square, disabled && styles.disabled, style]}
        pressedStyle={{ backgroundColor: colors.neutralPressed }}
      />
    );
  return (
    <GlassPressable
      {...common}
      tone={variant === 'primary' ? 'primary' : 'plain'}
      height={size}
      selected={selected}
      style={[square, style]}
    />
  );
}

const styles = StyleSheet.create({
  button: { flexDirection: 'row', gap: space.sm - 2, paddingVertical: 6 },
  block: { alignSelf: 'stretch' },
  // Sozinha numa coluna, a ação de apoio não vira uma faixa.
  hug: { alignSelf: 'center' },
  large: { fontSize: 17, lineHeight: 22 },
  disabled: { opacity: 0.5 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  icon: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
});
