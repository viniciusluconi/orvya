import { StyleSheet, View } from 'react-native';
import { Badge, type BadgeTone } from '@/components/Badge';
import { Row, RowText } from '@/components/Row';
import { Text, type TextTone } from '@/components/Text';
import { SwipeRow, type SwipeAction } from '@/features/financeiro/SwipeRow';
import { showMenu } from '@/lib/dialogs';
import { space } from '@/theme';

/** Ação de uma linha: por gesto, pelo toque longo e pelo VoiceOver. */
export interface RowAction extends SwipeAction {
  destructive?: boolean;
}

export interface MoneyRowProps {
  title: string;
  /** Linhas de apoio, na ordem. As vazias não ocupam espaço. */
  lines?: (string | false | null | undefined)[];
  /** Data e outros dados curtos, na última linha. */
  meta?: string | null;
  /** Valor já formatado. */
  value: string;
  /** Embaixo do valor (ex.: "Recebido R$ 4.300,00"). */
  note?: string | null;
  noteTone?: TextTone;
  badge?: { label: string; tone: BadgeTone };
  actions?: RowAction[];
  onPress: () => void;
  last?: boolean;
}

/** Linha de valor: o que é e de quem, à esquerda; quanto e em que situação, à direita. */
export function MoneyRow({
  title,
  lines = [],
  meta,
  value,
  note,
  noteTone = 'muted',
  badge,
  actions = [],
  onPress,
  last,
}: MoneyRowProps) {
  const texts = lines.filter((line): line is string => !!line);
  return (
    <SwipeRow actions={actions}>
      <Row
        last={last}
        onPress={onPress}
        onLongPress={actions.length ? () => showMenu(actions, { title }) : undefined}
        accessibilityLabel={[title, value, note, badge?.label, ...texts, meta].filter(Boolean).join(', ')}
        accessibilityActions={actions.map(({ label }) => ({ name: label, label }))}
        onAccessibilityAction={(name) => actions.find(({ label }) => label === name)?.onPress()}
        trailing={
          <View style={styles.trailing}>
            <Text variant="medium" align="right">
              {value}
            </Text>
            {!!note && (
              <Text variant="small" tone={noteTone} align="right">
                {note}
              </Text>
            )}
            {badge && (
              <Badge tone={badge.tone} style={styles.end}>
                {badge.label}
              </Badge>
            )}
          </View>
        }
      >
        <Text variant="medium" numberOfLines={2}>
          {title}
        </Text>
        {texts.map((line, index) => (
          <RowText key={`${index} ${line}`} muted={index > 0}>
            {line}
          </RowText>
        ))}
        {!!meta && (
          <Text variant="small" tone="muted">
            {meta}
          </Text>
        )}
      </Row>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  trailing: { alignItems: 'flex-end', gap: space.xs + 2, maxWidth: '46%' },
  end: { alignSelf: 'flex-end' },
});
