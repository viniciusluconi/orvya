import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { alpha, colors, radius } from '@/theme';
import { GlassPressable } from './Glass';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

/** Tons das etiquetas do web. */
export type BadgeTone = 'success' | 'danger' | 'warning' | 'caution' | 'info' | 'neutral' | 'primary';

const soft = (color: string) => ({
  text: color,
  background: alpha(color, 0.08),
  outline: alpha(color, 0.18),
});
// No web em uso, atenção e cautela saem em cinza, como o neutro. O tom segue separado para a cor poder mudar aqui.
const gray = { text: colors.text, background: colors.field, outline: alpha(colors.text, 0.08) };

const TONES: Record<BadgeTone, { text: string; background: string; outline: string; solid: string }> = {
  success: {
    text: colors.successText,
    background: colors.successSoft,
    outline: alpha(colors.successText, 0.6),
    solid: colors.success,
  },
  danger: { ...soft(colors.dangerText), solid: colors.danger },
  info: { ...soft(colors.primary), solid: colors.primary },
  primary: { ...soft(colors.primary), solid: colors.primary },
  warning: { ...gray, solid: colors.warning },
  caution: { ...gray, solid: colors.warning },
  neutral: { ...gray, solid: colors.muted },
};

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
    <View
      style={[
        styles.badge,
        {
          backgroundColor: solid ? look.solid : look.background,
          borderColor: solid ? look.solid : look.outline,
          borderRadius: solid || tone === 'success' ? radius.badge : radius.chip,
        },
        style,
      ]}
    >
      {icon && <Icon name={icon} size={12} color={color} />}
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

/** Quantidade num selo: branco com contorno, ou vermelho cheio para o que pede atenção. */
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
      style={[
        styles.counter,
        alert
          ? { backgroundColor: colors.danger, borderColor: colors.danger }
          : { backgroundColor: colors.background, borderColor: colors.border },
      ]}
    >
      <Text
        variant="tiny"
        maxFontSizeMultiplier={1.1}
        style={{ color: alert ? colors.inverse : colors.icon }}
      >
        {typeof value === 'number' && value > 99 ? '99+' : String(value)}
      </Text>
    </View>
  );
}

/** Altura dos filtros aplicados. */
const CHIP = 32;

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
      {icon && <Icon name={icon} size={12} color={colors.muted} />}
      <Text variant="small" numberOfLines={1} style={styles.chipText}>
        {children}
      </Text>
    </>
  );
  if (!onRemove) return <View style={[styles.chip, styles.still]}>{content}</View>;
  return (
    <GlassPressable
      height={CHIP}
      accessibilityRole="button"
      accessibilityLabel={`Remover ${children}`}
      hitSlop={{ top: 6, bottom: 6 }}
      onPress={onRemove}
      contentStyle={styles.chip}
    >
      {content}
      <Icon name="times" size={12} color={colors.muted} />
    </GlassPressable>
  );
}

/** Bolinha de situação, sempre ao lado do texto que a explica. */
export function StatusDot({ tone }: { tone: BadgeTone | 'off' }) {
  return (
    <View style={[styles.dot, { backgroundColor: tone === 'off' ? colors.border : TONES[tone].solid }]} />
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    minHeight: 20,
    maxWidth: '100%',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderWidth: 1,
  },
  strike: { textDecorationLine: 'line-through' },
  counter: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: radius.control,
  },
  chip: {
    flexDirection: 'row',
    gap: 6,
    // Cabe um período inteiro ("Último andamento 23/09/2026 a 22/12/2026").
    maxWidth: 300,
    paddingHorizontal: 12,
  },
  still: { alignItems: 'center', height: CHIP, borderRadius: CHIP / 2, backgroundColor: colors.field },
  chipText: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
