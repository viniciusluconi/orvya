import { use, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { LastRow } from '@/components/Row';
import { RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime } from '@/lib/format';
import { colors, space } from '@/theme';
import { excerpt, valueText } from './values';

export interface HistoryItem {
  auditId: string;
  at: string;
  /** `CREATE` é o cadastro da ficha: não tem campo nem valores. */
  kind: 'CREATE' | 'CHANGE';
  field: string | null;
  label: string;
  beforeText: string | null;
  afterText: string | null;
  actorName: string | null;
  source: keyof typeof SOURCES;
  restored: boolean;
  restorable: boolean;
}

/** Por onde veio a alteração. */
const SOURCES = {
  PERSON: 'Pessoa',
  CAPTAIN: 'Assistente',
  MONITOR: 'Monitoramento',
  IMPORT: 'Importação',
  SYSTEM: 'Sistema',
};

/** Linhas de um texto longo (observações) antes do "Ver mais". */
const LINES = 6;
const isLong = (text: string | null) => !!text && (text.length > 280 || text.split('\n').length > LINES);

/** Uma alteração: o campo, o valor de antes e o de depois, quando, quem e por onde. */
export function HistoryRow({
  item,
  restoring,
  disabled,
  onRestore,
}: {
  item: HistoryItem;
  restoring: boolean;
  disabled: boolean;
  onRestore?: () => void;
}) {
  const last = use(LastRow);
  const [expanded, setExpanded] = useState(false);
  const before = valueText(item.field, item.beforeText);
  const after = valueText(item.field, item.afterText);
  const long = isLong(before) || isLong(after);
  const lines = long && !expanded ? LINES : undefined;
  const origin = SOURCES[item.source] ?? SOURCES.SYSTEM;
  const author =
    item.actorName && item.source !== 'PERSON' ? `${item.actorName} · ${origin}` : (item.actorName ?? origin);
  const when = dateTime(item.at);
  const change = item.kind === 'CHANGE' ? ` De ${before ?? 'vazio'} para ${after ?? 'vazio'}.` : '';
  return (
    <View>
      <View
        accessible
        accessibilityLabel={`${item.label}${item.restored ? ', restaurado' : ''}.${change} ${when}, ${author}`}
        style={styles.content}
      >
        <View style={[styles.title, onRestore && styles.besideRestore]}>
          <Text variant="medium" style={styles.shrink}>
            {item.label}
          </Text>
          {item.restored && <Badge tone="info">Restaurado</Badge>}
        </View>
        {item.kind === 'CHANGE' && (
          <View style={styles.values}>
            <Value text={before} lines={lines} />
            <Icon name="arrow-right" size="small" color={colors.muted} style={styles.arrow} />
            <Value text={after} lines={lines} />
          </View>
        )}
        {long && (
          <Button
            title={expanded ? 'Ver menos' : 'Ver mais'}
            variant="neutral"
            size="sm"
            onPress={() => setExpanded(!expanded)}
            style={styles.more}
          />
        )}
        <Text tone="muted">{`${when} · ${author}`}</Text>
      </View>
      {onRestore && (
        <Button
          title="Restaurar"
          variant="neutral"
          size="sm"
          loading={restoring}
          disabled={disabled}
          accessibilityLabel={`Restaurar ${item.label}: voltar a ${excerpt(before ?? 'vazio')}`}
          onPress={onRestore}
          style={styles.restore}
        />
      )}
      {!last && <RowLine />}
    </View>
  );
}

const Value = ({ text, lines }: { text: string | null; lines?: number }) => (
  <Text tone={text ? 'default' : 'muted'} numberOfLines={lines} style={styles.shrink}>
    {text ?? '(vazio)'}
  </Text>
);

const styles = StyleSheet.create({
  content: { gap: space.xs, paddingHorizontal: space.lg, paddingVertical: space.md },
  title: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  // O botão fica por cima, à direita do nome do campo, para o VoiceOver alcançar os dois.
  besideRestore: { paddingRight: 108 },
  restore: { position: 'absolute', top: space.md - 6, right: space.lg },
  shrink: { flexShrink: 1 },
  values: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm, rowGap: space.xs },
  arrow: { height: 20 },
  more: { alignSelf: 'flex-start' },
});
