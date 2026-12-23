import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, View, type StyleProp, type ViewStyle } from 'react-native';
import { haptics } from '@/lib/haptics';
import { colors, hairline, size, space } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export interface RowProps {
  onPress?: () => void;
  onLongPress?: () => void;
  /** Antes do texto: avatar, ícone ou caixa de marcar. */
  leading?: ReactNode;
  children: ReactNode;
  /** Depois do texto: valor, contador ou botões. */
  trailing?: ReactNode;
  /** Linha marcada numa seleção. */
  selected?: boolean;
  /** Linha aberta a partir de uma notificação. */
  highlighted?: boolean;
  /** Sem a linha divisória. */
  last?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityActions?: { name: string; label: string }[];
  onAccessibilityAction?: (name: string) => void;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** Linha de lista de ponta a ponta, com divisória fina, no lugar das tabelas do web. */
export function Row({
  onPress,
  onLongPress,
  leading,
  children,
  trailing,
  selected,
  highlighted,
  last,
  onAccessibilityAction,
  style,
  ...props
}: RowProps) {
  const look = [
    styles.row,
    !last && styles.divided,
    highlighted && { backgroundColor: colors.primarySoft },
    selected && { backgroundColor: colors.neutral },
  ];
  const content = (
    <>
      {leading}
      <View style={styles.content}>{children}</View>
      {trailing}
    </>
  );
  // Linha que só informa: como botão desligado, o VoiceOver a leria "indisponível" e não alcançaria os botões de dentro.
  if (!onPress && !onLongPress && !onAccessibilityAction)
    return (
      <View {...props} accessible={!!props.accessibilityLabel} style={[look, style]}>
        {content}
      </View>
    );
  return (
    <Pressable
      {...props}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={{ selected }}
      onAccessibilityAction={
        onAccessibilityAction && ((event) => onAccessibilityAction(event.nativeEvent.actionName))
      }
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [look, pressed && { backgroundColor: colors.pressed }, style]}
    >
      {content}
    </Pressable>
  );
}

/** Nome em destaque de uma linha: azul e seminegrito, como os nomes clicáveis das listas do web. */
export function RowTitle({
  children,
  lines = 1,
  done,
}: {
  children: string;
  lines?: number;
  done?: boolean;
}) {
  return (
    <Text
      variant="strong"
      tone={done ? 'muted' : 'primary'}
      numberOfLines={lines}
      style={done && styles.done}
    >
      {children}
    </Text>
  );
}

/** Texto secundário de uma linha. */
export function RowText({
  children,
  lines = 1,
  muted,
}: {
  children: string;
  lines?: number;
  muted?: boolean;
}) {
  return (
    <Text numberOfLines={lines} tone={muted ? 'muted' : 'default'}>
      {children}
    </Text>
  );
}

/** Metadado pequeno com ícone (data, hora, quantidade). */
export function RowMeta({
  icon,
  children,
  tone = 'muted',
}: {
  icon?: IconName;
  children: string;
  tone?: 'muted' | 'danger' | 'default';
}) {
  const color = { muted: colors.muted, danger: colors.danger, default: colors.text }[tone];
  return (
    <View style={styles.meta}>
      {icon && <Icon name={icon} size={12} color={color} />}
      <Text variant="small" style={{ color }} numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

/** Grupo de linhas de menu ou de ajustes, num cartão só. */
export function MenuGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={styles.group}>
      {!!title && (
        <Text variant="smallStrong" tone="muted" accessibilityRole="header" style={styles.groupTitle}>
          {title}
        </Text>
      )}
      <View style={styles.groupCard}>{children}</View>
    </View>
  );
}

/** Linha de menu: ícone, texto, valor atual e a seta. */
export function MenuRow({
  icon,
  label,
  description,
  value,
  badge,
  badgeLabel,
  danger,
  disabled,
  last,
  hideArrow,
  onPress,
  testID,
}: {
  icon?: IconName;
  label: string;
  description?: string;
  /** Valor atual, à direita. */
  value?: string;
  badge?: ReactNode;
  /** O que o selo diz, para o VoiceOver. */
  badgeLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  last?: boolean;
  hideArrow?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  // Com rótulo próprio, o VoiceOver não lê os textos de dentro da linha: a descrição e o selo vão como valor dela.
  const details = [description, badgeLabel].filter(Boolean).join(', ');
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      accessibilityValue={details ? { text: details } : undefined}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menu,
        !last && styles.divided,
        pressed && { backgroundColor: colors.pressed },
        disabled && styles.disabled,
      ]}
    >
      {icon && <Icon name={icon} size={20} color={danger ? colors.danger : colors.muted} />}
      <View style={styles.menuText}>
        <Text variant="input" tone={danger ? 'danger' : 'default'} numberOfLines={2}>
          {label}
        </Text>
        {!!description && (
          <Text variant="small" tone="muted">
            {description}
          </Text>
        )}
      </View>
      {!!value && (
        <Text tone="muted" numberOfLines={1} style={styles.menuValue}>
          {value}
        </Text>
      )}
      {badge}
      {!hideArrow && !danger && <Icon name="angle-right" size={16} color={colors.subtle} />}
    </Pressable>
  );
}

/** Ajuste liga e desliga, com o texto à esquerda, como nos Ajustes do iPhone. */
export function SwitchRow({
  label,
  description,
  value,
  onChange,
  disabled,
  last,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  last?: boolean;
}) {
  return (
    <View style={[styles.menu, !last && styles.divided, disabled && styles.disabled]}>
      <View style={styles.menuText}>
        <Text variant="input">{label}</Text>
        {!!description && (
          <Text variant="small" tone="muted">
            {description}
          </Text>
        )}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          haptics.selection();
          onChange(next);
        }}
        trackColor={{ true: colors.primary, false: colors.border }}
        ios_backgroundColor={colors.border}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    backgroundColor: colors.background,
  },
  divided: { borderBottomWidth: hairline, borderBottomColor: colors.border },
  content: { flex: 1, gap: 3, minWidth: 0 },
  done: { textDecorationLine: 'line-through' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexShrink: 1 },
  group: { gap: space.sm },
  groupTitle: { paddingHorizontal: space.xs },
  groupCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: colors.background,
  },
  menu: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + 6,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 2,
  },
  menuText: { flex: 1, gap: 2 },
  menuValue: { maxWidth: '45%' },
  disabled: { opacity: 0.5 },
});
