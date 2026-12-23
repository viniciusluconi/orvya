import { router, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useToday } from '@/components/Calendar';
import { Icon, type IconName } from '@/components/Icon';
import { Skeleton } from '@/components/Loading';
import { ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useSituationCounts } from '@/features/assinaturas/queries';
import { usePerms } from '@/lib/auth';
import { addDaysIso } from '@/lib/format';
import { colors, radius, size, space } from '@/theme';
import { StartRunButton } from './StartRunButton';
import { useCompletedEnvelopes, useSummary } from './queries';
import { agendaBetween, mattersMovedOn, mattersStoppedFor } from './rules';

/** Números do dia: compromissos, processos e assinatura digital. Cada linha abre a lista que o número conta. */
export function SummaryCards() {
  const today = useToday();
  const signature = usePerms().feature('odsign');
  const summary = useSummary(today);
  const envelopes = useSituationCounts();
  const completed = useCompletedEnvelopes(signature, today);

  if (summary.error && !summary.data)
    return <ErrorState compact error={summary.error} onRetry={() => void summary.refetch()} />;

  const commitments = summary.data?.commitments;
  const matters = summary.data?.matters;
  const tomorrow = addDaysIso(today, 1);
  const loading = summary.isPending;
  return (
    <View style={styles.cards}>
      <SummaryCard title="Compromissos" icon="calendar-alt">
        <Metric
          label="Hoje"
          value={commitments?.today}
          loading={loading}
          href={agendaBetween(today, today)}
          action={!!commitments?.today && <StartRunButton scope="today" />}
        />
        <Metric
          label="Atrasados"
          value={commitments?.overdue}
          loading={loading}
          alert
          href={{ pathname: '/agenda', params: { situacao: 'atrasadas' } }}
          action={!!commitments?.overdue && <StartRunButton scope="overdue" />}
        />
        <Metric
          label="Próximos 7 dias"
          value={commitments?.next7Days}
          loading={loading}
          href={agendaBetween(tomorrow, addDaysIso(today, 7))}
        />
      </SummaryCard>
      <SummaryCard title="Processos" icon="folder">
        <Metric
          label="Andamentos hoje"
          value={matters?.newMovementsToday}
          loading={loading}
          href={mattersMovedOn(today)}
        />
        <Metric
          label="Parados há 30 dias"
          value={matters?.withoutMovements30dActive}
          loading={loading}
          href={mattersStoppedFor(30, today)}
        />
        <Metric
          label="Parados há 60 dias"
          value={matters?.withoutMovements60dActive}
          loading={loading}
          href={mattersStoppedFor(60, today)}
        />
      </SummaryCard>
      {signature && (
        <SummaryCard title="Assinatura digital" icon="signature">
          <Metric
            label="Em curso"
            value={envelopes.data?.progress}
            loading={envelopes.isPending}
            href={'/assinaturas?situacao=progress' as Href}
          />
          <Metric
            label="Concluídos hoje"
            value={completed.data?.today}
            loading={completed.isPending}
            href={'/assinaturas?situacao=completed' as Href}
          />
          <Metric
            label="Concluídos na semana"
            value={completed.data?.week}
            loading={completed.isPending}
            href={'/assinaturas?situacao=completed' as Href}
          />
        </SummaryCard>
      )}
    </View>
  );
}

function SummaryCard({ title, icon, children }: { title: string; icon: IconName; children: ReactNode }) {
  return (
    <View style={styles.card}>
      <View style={styles.title}>
        <Icon name={icon} size={14} color={colors.muted} />
        <Text tone="muted" numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

/** Rótulo à esquerda e o número à direita. A linha toda abre a lista; a ação, entre os dois, tem o próprio toque. */
function Metric({
  label,
  value,
  loading,
  alert,
  href,
  action,
}: {
  label: string;
  value?: number;
  loading: boolean;
  /** Número em vermelho quando há algo a resolver. */
  alert?: boolean;
  href: Href;
  action?: ReactNode;
}) {
  const [pressed, setPressed] = useState(false);
  const number = value?.toLocaleString('pt-BR') ?? '—';
  const open = {
    disabled: loading,
    onPress: () => router.navigate(href),
    onPressIn: () => setPressed(true),
    onPressOut: () => setPressed(false),
  };
  return (
    <View style={[styles.metric, pressed && { backgroundColor: colors.pressed }]}>
      <Pressable
        {...open}
        accessibilityRole="button"
        accessibilityLabel={loading ? `${label}, carregando` : `${label}: ${number}`}
        style={styles.label}
      >
        <Text numberOfLines={1}>{label}</Text>
      </Pressable>
      {action}
      {/* Continuação do toque da linha: o rótulo já diz o número ao VoiceOver. */}
      <Pressable {...open} aria-hidden style={styles.number}>
        {loading ? (
          <Skeleton width={24} />
        ) : (
          <Text align="right" tone={alert && value ? 'danger' : 'default'}>
            {number}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  // Um por linha no iPhone; lado a lado no iPad.
  card: {
    flexGrow: 1,
    flexBasis: 210,
    paddingTop: space.lg,
    paddingBottom: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: colors.background,
  },
  title: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 2,
    paddingHorizontal: space.lg,
    paddingBottom: space.xs,
  },
  metric: { flexDirection: 'row', alignItems: 'stretch', minHeight: size.touch },
  label: { flex: 1, justifyContent: 'center', paddingLeft: space.lg },
  number: { minWidth: 40, alignItems: 'flex-end', justifyContent: 'center', paddingRight: space.lg },
});
