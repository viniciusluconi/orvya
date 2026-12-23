import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, hairline, space } from '@/theme';

/**
 * Linha de "Contato e acesso", como no web: ícone no círculo, rótulo pequeno, valor, observação e, à direita, o nome da
 * ação. A linha inteira responde ao toque; sem ação, ela só informa.
 */
export function AccessRow({
  icon,
  logo,
  label,
  value,
  empty,
  spokenValue = value,
  hint,
  action,
  onPress,
  last,
}: {
  icon?: IconName;
  /** Marca no lugar do ícone (Google, Apple). */
  logo?: ReactNode;
  label: string;
  value: string;
  /** Ainda sem valor: o texto sai em cinza. */
  empty?: boolean;
  /** Leitura em voz alta, quando o texto da tela não serve (ex.: as bolinhas da senha). */
  spokenValue?: string;
  hint?: string;
  /** O que o toque faz ("Alterar", "Desconectar"). */
  action?: string;
  onPress?: () => void;
  last?: boolean;
}) {
  const spoken = [label, spokenValue, hint].filter(Boolean).join(', ');
  const look = [styles.row, !last && styles.divided];
  const content = (
    <>
      <View style={styles.icon}>{logo ?? (icon && <Icon name={icon} size={18} color={colors.muted} />)}</View>
      <View style={styles.text}>
        <Text variant="small" tone="muted">
          {label}
        </Text>
        <Text variant="input" tone={empty ? 'muted' : 'default'}>
          {value}
        </Text>
        {!!hint && (
          <Text variant="small" tone="muted">
            {hint}
          </Text>
        )}
      </View>
      {!!action && (
        <Text variant="medium" tone="primary">
          {action}
        </Text>
      )}
    </>
  );
  if (!onPress)
    return (
      <View accessible accessibilityLabel={spoken} style={look}>
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint={action}
      onPress={onPress}
      style={({ pressed }) => [look, pressed && { backgroundColor: colors.pressed }]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  divided: { borderBottomWidth: hairline, borderBottomColor: colors.border },
  icon: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    backgroundColor: colors.neutral,
  },
  text: { flex: 1, minWidth: 0, gap: 1 },
});
