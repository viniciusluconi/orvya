import { StyleSheet } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Footer } from '@/components/Screen';
import type { AlertRow } from './types';
import { ACTION_ICONS, ACTION_LABELS, applies, type AlertAction } from './useAlertMarks';

const ACTIONS: AlertAction[] = ['read', 'unread', 'important', 'ordinary'];

/** Ações nas notificações escolhidas: a de leitura à vista e as demais no menu. */
export function SelectionBar({
  chosen,
  busy,
  onAction,
}: {
  chosen: AlertRow[];
  busy: boolean;
  onAction: (action: AlertAction) => unknown;
}) {
  const possible = ACTIONS.filter((action) => chosen.some((row) => applies(action, row)));
  const main = possible[0] ?? 'read';
  return (
    <Footer>
      <Button
        title={ACTION_LABELS[main].many}
        size="lg"
        style={styles.fill}
        loading={busy}
        disabled={!chosen.length}
        onPress={() => onAction(main)}
      />
      <IconButton
        icon="ellipsis-h"
        label="Mais ações"
        disabled={busy || possible.length < 2}
        menu={{
          actions: possible.slice(1).map((action) => ({
            label: ACTION_LABELS[action].many,
            icon: ACTION_ICONS[action],
            onPress: () => onAction(action),
          })),
        }}
        style={styles.more}
      />
    </Footer>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  more: { alignSelf: 'center' },
});
