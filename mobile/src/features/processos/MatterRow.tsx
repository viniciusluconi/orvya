import { dedupeCourtParts, MATTER_TYPE_LABEL } from '@orvya/shared';
import * as Clipboard from 'expo-clipboard';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { useToday } from '@/components/Calendar';
import { Icon } from '@/components/Icon';
import { Row, RowTitle } from '@/components/Row';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { TagChips } from '@/features/etiquetas/Tags';
import { usePerms } from '@/lib/auth';
import { showMenu, type MenuAction } from '@/lib/dialogs';
import { date } from '@/lib/format';
import { colors, space } from '@/theme';
import { openMatter } from './links';
import { MonitorIcon } from './MonitorIcon';
import { movementClock } from './movements';
import { canEditMatterItem, idleDays, IDLE_FROM, matterNumber, monitorLook } from './rules';
import { SwipeRow, type SwipeAction } from '@/components/SwipeRow';
import type { MatterListItem } from './types';
import type { MatterCommands } from './useMatterCommands';

/** Processo na lista: abre ao tocar; ao arrastar ou segurar, as ações que a pessoa pode fazer nele. */
export function MatterRow({
  matter,
  commands,
  onTag,
}: {
  matter: MatterListItem;
  commands: MatterCommands;
  onTag: () => void;
}) {
  const perms = usePerms();
  const today = useToday();
  const toast = useToast();
  const canEdit = !perms.readOnly && canEditMatterItem(perms.member, matter);
  const closed = matter.status === 'CLOSED';
  const lawsuit = matter.type === 'LAWSUIT';
  const number = matterNumber(matter);
  const idle = idleDays(matter, today);
  // Registros antigos podem trazer a vara repetida no juízo.
  const court = matter.forum ? dedupeCourtParts(matter.forum.split(' / ')).join(' / ') : '';
  const kind = [matter.actionType ?? (lawsuit ? '' : MATTER_TYPE_LABEL.CASE), court]
    .filter(Boolean)
    .join(' · ');
  const last = `Últ. andamento ${matter.lastMovementAt ? date(movementClock(matter.lastMovementAt).date) : '—'}`;
  const parked = idle >= IDLE_FROM ? `Parado há ${idle} dias` : null;

  const importance: SwipeAction = {
    label: matter.isImportant ? 'Desmarcar' : 'Importante',
    icon: 'exclamation',
    color: colors.danger,
    onPress: () => void commands.toggleImportant(matter),
  };
  const status: SwipeAction = {
    label: closed ? 'Ativar' : 'Encerrar',
    icon: closed ? 'undo' : 'archive',
    color: colors.primary,
    onPress: () => void commands.changeStatus(matter),
  };
  const tag: SwipeAction = { label: 'Etiquetar', icon: 'tag', color: colors.muted, onPress: onTag };

  const menu: MenuAction[] = [
    {
      label: 'Copiar número',
      onPress: () => {
        void Clipboard.setStringAsync(number);
        toast.success('Número do processo copiado.');
      },
      hidden: !matter.cnjNumber,
    },
    { label: tag.label, onPress: onTag, hidden: perms.readOnly },
    {
      label: matter.isImportant ? 'Desmarcar como importante' : 'Marcar como importante',
      onPress: importance.onPress,
      hidden: !canEdit,
    },
    { label: status.label, onPress: status.onPress, hidden: !canEdit },
  ];
  const visible = menu.filter((action) => !action.hidden);

  return (
    <SwipeRow
      leading={canEdit ? [importance] : []}
      trailing={perms.readOnly ? [] : canEdit ? [tag, status] : [tag]}
    >
      <Row
        onPress={() => openMatter(matter.id)}
        onLongPress={visible.length ? () => showMenu(visible, { title: matter.title }) : undefined}
        accessibilityLabel={[
          number,
          matter.title,
          kind,
          last,
          parked,
          closed && 'Encerrado',
          matter.isImportant && 'Importante',
          lawsuit && monitorLook(matter).label,
          matter.tags.length > 0 && `Etiquetas: ${matter.tags.map((item) => item.name).join(', ')}`,
        ]
          .filter(Boolean)
          .join(', ')}
        accessibilityActions={visible.map(({ label }) => ({ name: label, label }))}
        onAccessibilityAction={(name) => visible.find(({ label }) => label === name)?.onPress()}
      >
        <View style={styles.line}>
          <View style={styles.number}>
            <RowTitle>{number}</RowTitle>
            {lawsuit && <MonitorIcon matter={matter} />}
          </View>
          {matter.isImportant && (
            <Icon name="exclamation" size={16} color={colors.danger} label="Importante" />
          )}
          {closed && <Badge>Encerrado</Badge>}
        </View>
        <Text numberOfLines={2}>{matter.title}</Text>
        {!!kind && (
          <Text tone="muted" numberOfLines={1}>
            {kind}
          </Text>
        )}
        <View style={styles.foot}>
          <Text variant="small" tone="muted">
            {last}
          </Text>
          {parked && <Badge tone="warning">{parked}</Badge>}
          <TagChips tags={matter.tags} max={2} />
        </View>
      </Row>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  number: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
