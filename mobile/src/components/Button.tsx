import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { haptics } from '@/lib/haptics';
import { colors, radius, size as sizes, space } from '@/theme';
import { Icon, type IconName } from './Icon';
import { PressScale } from './PressScale';
import { Text } from './Text';

/** Botões em pílula, como no web: azul na ação principal, cinza claro nas demais, vermelho nas que destroem. */
export type ButtonVariant = 'primary' | 'neutral' | 'danger' | 'dangerSoft' | 'link';

const VARIANTS: Record<ButtonVariant, { background: string; pressed: string; text: string }> = {
  primary: { background: colors.primary, pressed: colors.primaryPressed, text: colors.inverse },
  neutral: { background: colors.neutral, pressed: colors.neutralPressed, text: colors.text },
  danger: { background: colors.danger, pressed: colors.dangerText, text: colors.inverse },
  /** Fundo neutro com texto vermelho (ex.: "Não é do escritório"). */
  dangerSoft: { background: colors.neutral, pressed: colors.neutralPressed, text: colors.danger },
  link: { background: 'transparent', pressed: colors.primarySoft, text: colors.primary },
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
    <PressScale
      {...props}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      hitSlop={{ top: (sizes.touch - height) / 2, bottom: (sizes.touch - height) / 2 }}
      onPress={() => {
        if (haptic) haptics.tap();
        onPress();
      }}
      style={[
        styles.button,
        {
          minHeight: height,
          paddingHorizontal: variant === 'link' ? space.sm : size === 'sm' ? space.lg : space.xl,
          backgroundColor: look.background,
        },
        block && styles.block,
        disabled && styles.disabled,
        style,
      ]}
      pressedStyle={{ backgroundColor: look.pressed }}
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
    </PressScale>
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
  variant?: 'plain' | 'neutral' | 'primary';
  color?: string;
  size?: number;
  iconSize?: number;
  disabled?: boolean;
  loading?: boolean;
  selected?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** Botão redondo só com ícone (38, como no web, com área de toque de 44). */
export function IconButton({
  icon,
  label,
  onPress,
  variant = 'plain',
  color,
  size = sizes.control,
  iconSize = 20,
  disabled,
  loading,
  selected,
  testID,
  style,
}: IconButtonProps) {
  const background = { plain: 'transparent', neutral: colors.neutral, primary: colors.primary }[variant];
  const pressedBackground = variant === 'primary' ? colors.primaryPressed : colors.neutralPressed;
  const slop = Math.max(0, (sizes.touch - size) / 2);
  const tint = color ?? (variant === 'primary' ? colors.inverse : colors.icon);
  return (
    <PressScale
      testID={testID}
      to={0.88}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading, selected }}
      disabled={disabled || loading}
      hitSlop={slop}
      onPress={onPress}
      style={[
        styles.icon,
        { width: size, height: size, backgroundColor: selected ? pressedBackground : background },
        disabled && styles.disabled,
        style,
      ]}
      pressedStyle={{ backgroundColor: pressedBackground }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={tint} />
      ) : (
        <Icon name={icon} size={iconSize} color={tint} />
      )}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm - 2,
    borderRadius: radius.pill,
    paddingVertical: 6,
  },
  block: { alignSelf: 'stretch' },
  large: { fontSize: 16, lineHeight: 22 },
  disabled: { opacity: 0.5 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  icon: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
});
