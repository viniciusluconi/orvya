import { ScrollView, StyleSheet, View } from 'react-native';
import { SkeletonCards } from '@/components/Loading';
import { Sheet } from '@/components/Sheet';
import { Banner, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { dateTime } from '@/lib/format';
import { space } from '@/theme';
import type { Destination } from './access';
import { alertContext, alertText, categoryLabel } from './presentation';
import type { AlertRow } from './types';

const REASONS = {
  missing: 'Este item está disponível no Orvya pelo computador.',
  forbidden: 'Seu perfil não tem acesso a este item. Fale com o administrador do escritório.',
} as const;

/** Notificação sem tela no app: o texto inteiro, que na lista aparece cortado. */
export function AlertSheet({
  open,
  onClose,
  alert,
  reason,
  error,
  onRetry,
}: {
  open: boolean;
  onClose: () => void;
  /** Vazio enquanto carrega. */
  alert: AlertRow | null;
  reason: Destination['reason'];
  error?: unknown;
  onRetry?: () => void;
}) {
  const context = alert && alertContext(alert);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Notificação"
      description={
        alert
          ? `${categoryLabel(alert.category)} · ${dateTime(alert.createdAt).replace(', ', ' às ')}`
          : undefined
      }
    >
      {alert ? (
        <ScrollView contentContainerStyle={styles.content}>
          {/* No corpo, e não no título da folha, que corta depois de duas linhas. */}
          <Text variant="heading">{alertText(alert.title)}</Text>
          {!!context && <Text>{context}</Text>}
          {!!alert.body && (
            <Text tone="muted" selectable>
              {alertText(alert.body)}
            </Text>
          )}
          {reason && <Banner tone="gray">{REASONS[reason]}</Banner>}
        </ScrollView>
      ) : error ? (
        <ErrorState compact error={error} onRetry={onRetry} />
      ) : (
        <View style={styles.content}>
          <SkeletonCards cards={1} />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.sm },
});
