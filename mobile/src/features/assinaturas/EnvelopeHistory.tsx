import { StyleSheet, View } from 'react-native';
import { SkeletonRows } from '@/components/Loading';
import { ScrollScreen } from '@/components/Screen';
import { EmptyState, QueryView } from '@/components/States';
import { Block } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime } from '@/lib/format';
import { colors, space } from '@/theme';
import { useEnvelopeEvents } from './queries';
import { withoutProvider } from './service';
import type { EnvelopeEvent } from './types';

/** Trilha do envelope, do registro à conclusão, com quem fez cada coisa. */
export function EnvelopeHistory({ id }: { id: string }) {
  const query = useEnvelopeEvents(id);
  return (
    <ScrollScreen onRefresh={() => query.refetch()}>
      <QueryView
        query={query}
        loading={
          <Block>
            <SkeletonRows />
          </Block>
        }
        isEmpty={({ items }) => !items.length}
        empty={<EmptyState illustration="history" title="Nenhum evento registrado" />}
      >
        {({ items }) => (
          <Block padded>
            {items.map((event, index) => (
              <Event
                key={event.id ?? `${index} ${event.createdAt}`}
                event={event}
                last={index === items.length - 1}
              />
            ))}
          </Block>
        )}
      </QueryView>
    </ScrollScreen>
  );
}

/** Sem a conta de assinaturas ligada, a trilha não está ao alcance. */
export function HistoryUnavailable() {
  return (
    <ScrollScreen>
      <EmptyState
        illustration="history"
        title="Histórico indisponível"
        description="O histórico volta quando as assinaturas forem reativadas."
      />
    </ScrollScreen>
  );
}

function Event({ event, last }: { event: EnvelopeEvent; last: boolean }) {
  const title = withoutProvider(event.actionLabel) ?? 'Atividade';
  const description = withoutProvider(event.description);
  const author = [event.actorName, event.actorEmail].filter(Boolean).join(' · ');
  // Quem assina age pelo link que recebeu; o resto é feito pelo sistema.
  const origin = event.source && (event.source === 'web' ? 'Link de assinatura' : 'Sistema');
  return (
    <View style={styles.event} accessible>
      <View style={styles.rail}>
        <View style={styles.dot} />
        {!last && <View style={styles.line} />}
      </View>
      <View style={[styles.text, !last && styles.spaced]}>
        <Text variant="strong">{title}</Text>
        {!!description && <Text>{description}</Text>}
        {!!author && (
          <Text variant="small" tone="muted">
            {author}
          </Text>
        )}
        <Text variant="small" tone="muted">
          {[event.createdAt && dateTime(event.createdAt), origin].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </View>
  );
}

const DOT = 10;

const styles = StyleSheet.create({
  event: { flexDirection: 'row', gap: space.md },
  rail: { width: DOT, alignItems: 'center' },
  dot: { width: DOT, height: DOT, marginTop: 5, borderRadius: DOT / 2, backgroundColor: colors.primary },
  line: { flex: 1, width: 1, marginTop: space.xs, backgroundColor: colors.border },
  text: { flex: 1, gap: 2 },
  spaced: { paddingBottom: space.xl },
});
