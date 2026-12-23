import { StyleSheet, View } from 'react-native';
import { formatBRL } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { Icon } from '@/components/Icon';
import { Row, RowText } from '@/components/Row';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { showMenu } from '@/lib/dialogs';
import { date } from '@/lib/format';
import { colors, space } from '@/theme';
import { chargeStatusLabel } from './charges';
import { dayOf, entryAbilities, entryDocument, entryStatus, entryTitle, type Entry } from './entries';
import { SwipeRow, type SwipeAction } from '@/components/SwipeRow';
import type { EntryActions } from './useEntryActions';

/** Lançamento na lista: toque abre, gesto ou toque longo dão baixa, desfazem, editam e excluem. */
export function EntryRow({
  entry,
  actions,
  showAccount,
}: {
  entry: Entry;
  actions: EntryActions;
  /** Com mais de uma conta e nenhuma escolhida no filtro. */
  showAccount: boolean;
}) {
  const { readOnly } = usePerms();
  const can = entryAbilities(entry, readOnly);
  const menu = actions.menuOf(entry);
  const incoming = entry.direction === 'IN';
  const title = entryTitle(entry);
  const status = entryStatus(entry);
  const document = entryDocument(entry);
  const settledOn =
    entry.settledAt && dayOf(entry.settledAt) !== dayOf(entry.dueDate)
      ? `${incoming ? 'Recebida' : 'Paga'} em ${date(entry.settledAt)}`
      : null;
  const charge = entry.chargeStatus && `Boleto: ${chargeStatusLabel(entry.chargeStatus)}`;
  const details = [
    entry.isTransfer ? 'Transferência' : entry.category.name,
    entry.costCenter?.name,
    document && `Doc. ${document}`,
    showAccount && entry.account.name,
  ].filter(Boolean);

  const lead: SwipeAction | undefined = can.settle
    ? {
        icon: 'check',
        label: incoming ? 'Recebida' : 'Paga',
        color: colors.success,
        onPress: () => actions.settle(entry),
      }
    : can.unsettle
      ? {
          icon: 'undo-alt',
          label: 'Desfazer',
          color: colors.muted,
          onPress: () => void actions.unsettle(entry),
        }
      : undefined;
  const swipes: SwipeAction[] = [];
  if (can.edit)
    swipes.push({ icon: 'edit', label: 'Editar', color: colors.primary, onPress: () => actions.edit(entry) });
  if (can.remove)
    swipes.push({
      icon: 'trash-alt',
      label: 'Excluir',
      color: colors.danger,
      onPress: () => void actions.remove(entry),
    });

  return (
    <SwipeRow leading={lead && [lead]} trailing={swipes} direct="leading">
      <Row
        onPress={() => actions.open(entry)}
        onLongPress={menu.length ? () => showMenu(menu, { title }) : undefined}
        accessibilityLabel={[
          title,
          entry.recurrenceGroupId && 'lançamento mensal',
          entry.counterpart?.name,
          `${incoming ? 'entrada' : 'saída'} de ${formatBRL(entry.value)}`,
          status.label,
          `vencimento ${date(entry.dueDate)}`,
          settledOn,
          ...details,
          charge,
        ]
          .filter(Boolean)
          .join(', ')}
        accessibilityActions={menu.map(({ label }) => ({ name: label, label }))}
        onAccessibilityAction={(name) => menu.find(({ label }) => label === name)?.onPress()}
        trailing={
          <View style={styles.trailing}>
            <Text variant="medium" tone={incoming ? 'primary' : 'danger'}>
              {`${incoming ? '' : '− '}${formatBRL(entry.value)}`}
            </Text>
            <Badge tone={status.tone} style={styles.end}>
              {status.label}
            </Badge>
          </View>
        }
      >
        <View style={styles.title}>
          {entry.isTransfer && <Icon name="exchange" size={14} color={colors.muted} style={styles.mark} />}
          {!!entry.recurrenceGroupId && (
            <Icon name="repeat" size={14} color={colors.muted} style={styles.mark} />
          )}
          <Text variant="strong" numberOfLines={2} style={styles.shrink}>
            {title}
          </Text>
        </View>
        {entry.counterpart && <RowText>{entry.counterpart.name}</RowText>}
        <View style={styles.meta}>
          {!entry.isTransfer && <View style={[styles.dot, { backgroundColor: entry.category.color }]} />}
          <Text variant="small" tone="muted" numberOfLines={1} style={styles.shrink}>
            {details.join(' · ')}
          </Text>
        </View>
        {settledOn && (
          <Text variant="small" tone="muted">
            {settledOn}
          </Text>
        )}
        {charge && (
          <Badge tone="info" wrap>
            {charge}
          </Badge>
        )}
      </Row>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  title: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs + 2 },
  mark: { marginTop: 3 },
  shrink: { flexShrink: 1 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  trailing: { alignItems: 'flex-end', gap: space.xs + 2, maxWidth: '46%' },
  end: { alignSelf: 'flex-end' },
});
