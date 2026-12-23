import { useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { Icon, type IconName } from '@/components/Icon';
import { Row } from '@/components/Row';
import { Text } from '@/components/Text';
import { showMenu } from '@/lib/dialogs';
import { dateTime } from '@/lib/format';
import { colors, hairline, space } from '@/theme';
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
import { ACTION_LABELS } from './useAlertMarks';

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
  const swipe = useRef<SwipeableMethods>(null);
  const unread = !alert.readAt;
  const title = alertText(alert.title);
  const context = alertContext(alert);
  const body = alertPreview(alert.body);
  const read = ACTION_LABELS[unread ? 'read' : 'unread'].one;
  const important = ACTION_LABELS[alert.important ? 'ordinary' : 'important'].one;
  const actions = [
    { label: read, onPress: onToggleRead },
    { label: important, onPress: onToggleImportant },
    { label: 'Selecionar', onPress: onSelect },
  ];
  const suggestions = alert.matter && !selection ? (alert.hearingSuggestions ?? []) : [];
  return (
    <ReanimatedSwipeable
      ref={swipe}
      friction={1.5}
      overshootFriction={8}
      // A borda da tela fica para o gesto de voltar do iPhone.
      hitSlop={{ left: -24 }}
      enabled={!selection}
      renderLeftActions={(progress) => (
        <Reveal
          progress={progress}
          icon={unread ? 'envelope-open' : 'envelope'}
          label={unread ? 'Lida' : 'Não lida'}
          color={colors.primary}
        />
      )}
      renderRightActions={(progress) => (
        <Reveal
          progress={progress}
          icon="exclamation"
          label={alert.important ? 'Remover' : 'Importante'}
          color={alert.important ? colors.muted : colors.danger}
        />
      )}
      onSwipeableWillOpen={(direction) => {
        swipe.current?.close();
        if (direction === SwipeDirection.RIGHT) onToggleRead();
        else onToggleImportant();
      }}
    >
      <View style={[styles.item, unread && styles.unread, selection?.checked && styles.checked]}>
        <Row
          last
          style={[styles.row, !selection && styles.rowWithMarks]}
          selected={selection?.checked}
          onPress={selection ? onSelect : onOpen}
          onLongPress={selection ? undefined : () => showMenu(actions, { title })}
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
          accessibilityActions={selection ? undefined : actions.map(({ label }) => ({ name: label, label }))}
          onAccessibilityAction={(name) => actions.find(({ label }) => label === name)?.onPress()}
          leading={
            <View style={styles.leading}>
              {selection && (
                <Icon
                  name={selection.checked ? 'check-square' : 'square'}
                  size={20}
                  color={selection.checked ? colors.primary : colors.muted}
                />
              )}
              <Icon
                name={categoryIcon(alert.category)}
                size={16}
                color={unread ? colors.primary : colors.muted}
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
            <Mark label={read} onPress={onToggleRead}>
              <View style={[styles.dot, unread ? styles.dotUnread : styles.dotRead]} />
            </Mark>
            <Mark label={important} onPress={onToggleImportant}>
              <Icon name="exclamation" size={16} color={alert.important ? colors.danger : colors.subtle} />
            </Mark>
          </View>
        )}
        {!!alert.matter && suggestions.length > 0 && (
          <View style={styles.suggestions}>
            <HearingChips origin={{ matter: alert.matter, alertId: alert.id }} suggestions={suggestions} />
          </View>
        )}
      </View>
    </ReanimatedSwipeable>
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

/** O que aparece por baixo da linha arrastada: diz o que vai acontecer ao soltar. */
function Reveal({
  progress,
  icon,
  label,
  color,
}: {
  progress: SharedValue<number>;
  icon: IconName;
  label: string;
  color: string;
}) {
  // Com a linha fechada, um fio desta cor apareceria nas bordas dela.
  const visibility = useAnimatedStyle(() => ({ opacity: progress.get() > 0 ? 1 : 0 }));
  return (
    <Animated.View
      style={[styles.reveal, { backgroundColor: color }, visibility]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name={icon} size={20} color={colors.inverse} />
      <Text variant="tiny" tone="inverse" numberOfLines={1} maxFontSizeMultiplier={1.1}>
        {label}
      </Text>
    </Animated.View>
  );
}

const MARKS_WIDTH = 44;
const MARK_HEIGHT = 34;

const styles = StyleSheet.create({
  item: {
    // Uma notificação de duas linhas ainda comporta os dois botões da direita.
    minHeight: MARK_HEIGHT * 2 + space.xs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  unread: { backgroundColor: colors.primarySoft },
  checked: { backgroundColor: colors.neutral },
  row: { backgroundColor: 'transparent' },
  rowWithMarks: { paddingRight: space.xs + MARKS_WIDTH },
  leading: { flexDirection: 'row', gap: space.md },
  category: { marginTop: 2 },
  titleLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  title: { flex: 1 },
  time: { lineHeight: 20 },
  marks: { position: 'absolute', top: space.xs, right: 0, width: MARKS_WIDTH },
  mark: { height: MARK_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotUnread: { backgroundColor: colors.primary },
  dotRead: { borderWidth: 1.5, borderColor: colors.subtle },
  suggestions: {
    paddingLeft: space.lg + 16 + space.md,
    paddingRight: space.lg,
    paddingBottom: space.md,
  },
  reveal: { width: 92, alignItems: 'center', justifyContent: 'center', gap: space.xs },
});
