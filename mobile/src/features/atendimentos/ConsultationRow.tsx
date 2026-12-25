import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import type { MenuAction } from '@/components/Menu';
import { Row, RowText, RowTitle } from '@/components/Row';
import { Text } from '@/components/Text';
import { TagChips } from '@/features/etiquetas/Tags';
import { SwipeRow, type SwipeAction } from '@/components/SwipeRow';
import { usePerms } from '@/lib/auth';
import { date, relative } from '@/lib/format';
import { colors, space } from '@/theme';
import { WAITING_ON_LABEL, type ConsultationListItem } from './types';
import type { ConsultationCommands } from './useConsultationCommands';

/** Atendimento na lista: abre ao tocar; ao arrastar ou segurar, as ações que a pessoa pode fazer nele. */
export function ConsultationRow({
  item,
  commands,
}: {
  item: ConsultationListItem;
  commands: ConsultationCommands;
}) {
  const perms = usePerms();
  const active = item.status === 'ACTIVE';
  const clients = item.clients.map((client) => client.name).join(', ');
  const closed = active ? null : `Encerrado em ${date(item.closedAt)}`;
  // Depois de um mês, o tempo vira a data: "há 6 dias", "em 13/11/2026".
  const when = relative(item.lastNoteAt);
  const last = [
    when ? `Último registro ${/^\d/.test(when) ? 'em ' : ''}${when}` : 'Sem registros',
    item.responsibleName,
  ]
    .filter(Boolean)
    .join(' · ');

  const status = active ? 'Encerrar' : 'Reabrir';
  const changeStatus = () => void commands.changeStatus(item);
  const menu: MenuAction[] = [];
  const swipes: SwipeAction[] = [];
  if (active && !perms.readOnly) {
    // As opções já à vista, em vez de um item que abriria outro menu.
    menu.push(...commands.waitingMenu(item).actions);
    swipes.push({
      label: 'A vez',
      icon: 'user-clock',
      color: colors.muted,
      onPress: () => void commands.askWaiting(item),
    });
  }
  if (item.permissions.canEdit && !perms.readOnly) {
    menu.push({ label: status, divided: true, onPress: changeStatus });
    swipes.push({
      label: status,
      icon: active ? 'archive' : 'undo',
      color: colors.primary,
      onPress: changeStatus,
    });
  }

  return (
    <SwipeRow trailing={swipes}>
      <Row
        onPress={() => router.push(`/atendimentos/${item.id}` as Href)}
        menu={{ actions: menu }}
        accessibilityLabel={[
          item.subject,
          clients,
          item.matter?.title,
          closed,
          item.waitingOn &&
            `${WAITING_ON_LABEL[item.waitingOn]}${item.waitingSince ? ` desde ${date(item.waitingSince)}` : ''}`,
          last,
          item.tags.length > 0 && `Etiquetas: ${item.tags.map((tag) => tag.name).join(', ')}`,
        ]
          .filter(Boolean)
          .join(', ')}
      >
        <RowTitle lines={2}>{item.subject}</RowTitle>
        <RowText>{clients}</RowText>
        {!!item.matter && <RowText muted>{item.matter.title}</RowText>}
        {(closed || item.waitingOn || item.tags.length > 0) && (
          <View style={styles.badges}>
            {closed && <Badge>{closed}</Badge>}
            {item.waitingOn && (
              <Badge tone={item.waitingOn === 'CLIENT' ? 'warning' : 'info'}>
                {WAITING_ON_LABEL[item.waitingOn]}
              </Badge>
            )}
            <TagChips tags={item.tags} max={3} />
          </View>
        )}
        <Text variant="small" tone="muted" numberOfLines={2}>
          {last}
        </Text>
      </Row>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs, paddingVertical: 2 },
});
