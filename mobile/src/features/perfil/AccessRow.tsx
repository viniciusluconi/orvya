import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { iconSize, space } from '@/theme';

/** Linha de "Contato e acesso": ícone, rótulo pequeno, valor, observação e, à direita, o botão. Sem ação, ela só informa. */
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
  /** Nome do botão ("Alterar", "Desconectar"). */
  action?: string;
  onPress?: () => void;
  last?: boolean;
}) {
  return (
    <View style={styles.row}>
      <View
        accessible
        accessibilityLabel={[label, spokenValue, hint].filter(Boolean).join(', ')}
        style={styles.main}
      >
        {logo ? <View style={styles.logo}>{logo}</View> : icon && <Icon name={icon} />}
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
      </View>
      {!!action && onPress && (
        <Button
          title={action}
          // "Alterar senha", "Desconectar conta Google", "Conectar ID Apple".
          accessibilityLabel={`${action} ${label.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase())}`}
          variant="neutral"
          size="sm"
          onPress={onPress}
        />
      )}
      {!last && <RowLine inset={space.lg + iconSize.text + space.md} end={space.lg} />}
    </View>
  );
}

const styles = StyleSheet.create({
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  // A marca ocupa o lugar de um ícone.
  logo: { width: iconSize.text, alignItems: 'center' },
  text: { flex: 1, minWidth: 0, gap: 1 },
});
