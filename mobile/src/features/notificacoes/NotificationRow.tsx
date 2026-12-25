import { use } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon } from '@/components/Icon';
import type { MenuAction } from '@/components/Menu';
import { LastRow, Row } from '@/components/Row';
import { RowLine, useBackdrop } from '@/components/Surface';
import { SwipeRow } from '@/components/SwipeRow';
import { Text } from '@/components/Text';
import { dateTime } from '@/lib/format';
import { colors, iconSize, space } from '@/theme';
import { HearingChips } from './HearingSuggestions';
import {
  alertContext,
  alertPreview,
  alertText,
  alertTime,
  categoryIcon,
  categoryLabel,
} from './presentation';
import type { AlertRow } from './types';
import { ACTION_ICONS, ACTION_LABELS, type AlertAction } from './useAlertMarks';

/**
 * Uma notificação. O toque abre; arrastar para a direita troca entre lida e não lida e, para a esquerda, guarda nos
 * importantes. A bolinha e o ponto de exclamação, à direita, fazem o mesmo com um toque, como no web.
 */
export function NotificationRow({
  alert,
  now,
  selection,
  onOpen,
  onToggleRead,
  onToggleImportant,
  onSelect,
}: {
  alert: AlertRow;
  now: number;
  /** Presente enquanto a pessoa escolhe várias. */
  selection?: { checked: boolean };
  onOpen: () => void;
  onToggleRead: () => void;
  onToggleImportant: () => void;
  /** Marca ou desmarca a linha; fora da seleção, começa uma. */
  onSelect: () => void;
}) {
  const closing = use(LastRow);
  const backgroundColor = useBackdrop();
  const unread = !alert.readAt;
  const title = alertText(alert.title);
  const context = alertContext(alert);
  const body = alertPreview(alert.body);
  const actionOf = (action: AlertAction, onPress: () => void) => ({
    label: ACTION_LABELS[action].one,
    icon: ACTION_ICONS[action],
    onPress,
  });
  const read = actionOf(unread ? 'read' : 'unread', onToggleRead);
  const important = actionOf(alert.important ? 'ordinary' : 'important', onToggleImportant);
  const actions: MenuAction[] = [
    read,
    important,
    { label: 'Selecionar', icon: 'check-square', onPress: onSelect },
  ];
  const suggestions = alert.matter && !selection ? (alert.hearingSuggestions ?? []) : [];
  return (
    <SwipeRow
      enabled={!selection}
      direct="both"
      leading={[
        {
          label: unread ? 'Lida' : 'Não lida',
          icon: unread ? 'envelope-open' : 'envelope',
          color: colors.primary,
          onPress: onToggleRead,
        },
      ]}
      trailing={[
        {
          label: alert.important ? 'Remover' : 'Importante',
          icon: 'exclamation',
          color: alert.important ? colors.gray : colors.danger,
          onPress: onToggleImportant,
        },
      ]}
    >
      <View
        style={[
          styles.item,
          { backgroundColor },
          unread && styles.unread,
          selection?.checked && styles.checked,
        ]}
      >
        <Row
          last
          style={[styles.row, !selection && styles.rowWithMarks]}
          selected={selection?.checked}
          onPress={selection ? onSelect : onOpen}
          menu={selection ? undefined : { actions }}
          accessibilityLabel={[
            unread && 'Não lida',
            alert.important && 'Importante',
            categoryLabel(alert.category),
            title,
            context,
            body,
            dateTime(alert.createdAt),
          ]
            .filter(Boolean)
            .join('. ')}
          accessibilityHint={selection || alert.link ? undefined : 'Abre o texto completo'}
          leading={
            <View style={styles.leading}>
              {selection && (
                <Icon
                  name={selection.checked ? 'check-square' : 'square'}
                  color={selection.checked ? colors.link : colors.muted}
                />
              )}
              <Icon
                name={categoryIcon(alert.category)}
                size="small"
                color={colors.muted}
                style={styles.category}
              />
            </View>
          }
        >
          <View style={styles.titleLine}>
            <Text variant={unread ? 'medium' : 'body'} numberOfLines={2} style={styles.title}>
              {title}
            </Text>
            <Text variant="small" tone="muted" style={styles.time}>
              {alertTime(alert.createdAt, now)}
            </Text>
          </View>
          {!!context && <Text numberOfLines={2}>{context}</Text>}
          {!!body && (
            <Text tone="muted" numberOfLines={2}>
              {body}
            </Text>
          )}
        </Row>
        {!selection && (
          <View style={styles.marks}>
            <Mark label={read.label} onPress={onToggleRead}>
              <View style={[styles.dot, unread ? styles.dotUnread : styles.dotRead]} />
            </Mark>
            <Mark label={important.label} onPress={onToggleImportant}>
              <Icon name="exclamation" size="small" color={alert.important ? colors.alert : colors.subtle} />
            </Mark>
          </View>
        )}
        {!!alert.matter && suggestions.length > 0 && (
          <View style={styles.suggestions}>
            <HearingChips origin={{ matter: alert.matter, alertId: alert.id }} suggestions={suggestions} />
          </View>
        )}
        {!closing && <RowLine inset={TEXT_START + (selection ? iconSize.text + LEADING_GAP : 0)} />}
      </View>
    </SwipeRow>
  );
}

/** Botão da coluna da direita. O VoiceOver tem a mesma ação na própria linha. */
function Mark({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={onPress}
      style={({ pressed }) => [styles.mark, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

const LEADING_GAP = space.md;
/** Onde o texto começa, depois do ícone da categoria. */
const TEXT_START = space.lg + iconSize.small + LEADING_GAP;
const MARKS_WIDTH = 44;
const MARK_HEIGHT = 34;

const styles = StyleSheet.create({
  item: {
    // Uma notificação de duas linhas ainda comporta os dois botões da direita.
    minHeight: MARK_HEIGHT * 2 + space.xs,
  },
  unread: { backgroundColor: colors.primarySoft },
  checked: { backgroundColor: colors.neutral },
  row: { backgroundColor: 'transparent' },
  rowWithMarks: { paddingRight: space.xs + MARKS_WIDTH },
  leading: { flexDirection: 'row', gap: LEADING_GAP },
  category: { marginTop: 2 },
  titleLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  title: { flex: 1 },
  // Na altura da primeira linha do título, que é maior.
  time: { marginTop: 1 },
  marks: { position: 'absolute', top: space.xs, right: 0, width: MARKS_WIDTH },
  mark: { height: MARK_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotUnread: { backgroundColor: colors.link },
  dotRead: { borderWidth: 1.5, borderColor: colors.subtle },
  suggestions: {
    paddingLeft: TEXT_START,
    paddingRight: space.lg,
    paddingBottom: space.md,
  },
});
