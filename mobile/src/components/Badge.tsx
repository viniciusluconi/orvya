import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, radius, size, space, type Color } from '@/theme';
import { GlassPressable } from './Glass';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

/** Tons das etiquetas do web. */
export type BadgeTone = 'success' | 'danger' | 'warning' | 'caution' | 'info' | 'neutral' | 'primary';

// No web em uso, atenção e cautela saem em cinza, como o neutro. O tom segue separado para a cor poder mudar aqui.
const gray = { text: colors.text, background: colors.neutral };

const blue = {
  text: colors.primaryText,
  background: colors.primary100,
  solid: colors.primary,
  dot: colors.link,
};
const orange = { ...gray, solid: colors.warning, dot: colors.attention };

const TONES: Record<BadgeTone, { text: Color; background: Color; solid: Color; dot: Color }> = {
  success: {
    text: colors.successText,
    background: colors.successSoft,
    solid: colors.success,
    dot: colors.done,
  },
  danger: {
    text: colors.dangerText,
    background: colors.dangerSoft,
    solid: colors.danger,
    dot: colors.alert,
  },
  info: blue,
  primary: blue,
  warning: orange,
  caution: orange,
  neutral: { ...gray, solid: colors.gray, dot: colors.muted },
};

/** Etiqueta de situação: só o fundo claro na cor do tom, sem contorno, como o resto do app. */
export function Badge({
  children,
  tone = 'neutral',
  solid,
  icon,
  strike,
  wrap,
  style,
}: {
  children: string;
  tone?: BadgeTone;
  /** Fundo na cor do tom, com texto branco. */
  solid?: boolean;
  icon?: IconName;
  strike?: boolean;
  /** Quebra a linha em vez de cortar o texto, como no web. */
  wrap?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const look = TONES[tone];
  const color = solid ? colors.inverse : look.text;
  return (
    <View style={[styles.badge, { backgroundColor: solid ? look.solid : look.background }, style]}>
      {icon && <Icon name={icon} size="small" color={color} />}
      <Text
        variant="tiny"
        numberOfLines={wrap ? undefined : 1}
        maxFontSizeMultiplier={1.2}
        style={[{ color, flexShrink: 1 }, strike && styles.strike]}
      >
        {children}
      </Text>
    </View>
  );
}

/** Quantidade num selo: cinza, ou vermelho cheio para o que pede atenção. */
export function Counter({
  value,
  tone = 'neutral',
  label,
}: {
  value: number | string;
  tone?: 'neutral' | 'danger';
  label?: string;
}) {
  const alert = tone === 'danger';
  return (
    <View
      accessible
      accessibilityLabel={label ?? String(value)}
      style={[styles.counter, alert && { backgroundColor: colors.danger }]}
    >
      <Text variant="tiny" tone={alert ? 'inverse' : 'default'} maxFontSizeMultiplier={1.1}>
        {typeof value === 'number' && value > 99 ? '99+' : String(value)}
      </Text>
    </View>
  );
}

/** Etiqueta de filtro aplicado ou de seleção, com o X para remover. */
export function Chip({
  children,
  onRemove,
  icon,
}: {
  children: string;
  onRemove?: () => void;
  icon?: IconName;
}) {
  const content = (
    <>
      {icon && <Icon name={icon} size="small" color={onRemove ? colors.action : colors.muted} />}
      <Text variant="small" numberOfLines={1} style={styles.chipText}>
        {children}
      </Text>
    </>
  );
  if (!onRemove) return <View style={[styles.chip, styles.still]}>{content}</View>;
  return (
    <GlassPressable
      height={size.small}
      accessibilityRole="button"
      accessibilityLabel={`Remover ${children}`}
      onPress={onRemove}
      contentStyle={styles.chip}
    >
      {content}
      <Icon name="times" size="small" />
    </GlassPressable>
  );
}

/** Bolinha de situação, sempre ao lado do texto que a explica. */
export function StatusDot({ tone }: { tone: BadgeTone | 'off' }) {
  return (
    <View style={[styles.dot, { backgroundColor: tone === 'off' ? colors.inactive : TONES[tone].dot }]} />
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    minHeight: 22,
    maxWidth: '100%',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.badge,
  },
  strike: { textDecorationLine: 'line-through' },
  counter: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: colors.neutral,
  },
  chip: {
    flexDirection: 'row',
    gap: 6,
    // Cabe um período inteiro ("Último andamento 23/09/2026 a 22/12/2026").
    maxWidth: 300,
    paddingHorizontal: space.md,
  },
  still: {
    alignItems: 'center',
    height: size.small,
    borderRadius: size.small / 2,
    backgroundColor: colors.neutral,
  },
  chipText: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
