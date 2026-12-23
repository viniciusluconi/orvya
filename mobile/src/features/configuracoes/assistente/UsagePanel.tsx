import { useQuery } from '@tanstack/react-query';
import { StyleSheet, View } from 'react-native';
import { Card, Divider, ProgressBar } from '@/components/Card';
import { Skeleton } from '@/components/Loading';
import { Banner, QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { formatCredits } from '@/features/assistente/credits';
import { plural } from '@/lib/format';
import { colors, space } from '@/theme';
import { monthText, USAGE_FEATURES, usageQuery, type AssistantAccount, type AssistantUsage } from './account';

/** Créditos do mês: o que resta e onde foram gastos. Só leitura. */
export function UsagePanel({ account }: { account: AssistantAccount }) {
  const usage = useQuery(usageQuery);
  return (
    <Card title="Uso e consumo" icon="chart-bar" meta={monthText(account.usage.month)}>
      <View style={styles.content}>
        <Balance account={account} />
        <QueryView query={usage} compact loading={<UsageSkeleton />}>
          {(data) => <Breakdown usage={data} />}
        </QueryView>
      </View>
    </Card>
  );
}

function Balance({ account }: { account: AssistantAccount }) {
  const { left, total, used, low, blocked, actions, planCredits } = account.usage;
  const limit = account.monthlyCreditLimit;
  return (
    <View style={styles.balance}>
      <View
        style={styles.balance}
        accessible
        accessibilityLabel={`Créditos do mês: ${formatCredits(left)} de ${formatCredits(total)} restantes`}
      >
        <Text variant="small" tone="muted">
          Créditos do mês
        </Text>
        <Text variant="section">
          {formatCredits(left)}
          <Text tone="muted">{` de ${formatCredits(total)} restantes`}</Text>
        </Text>
        <ProgressBar
          value={total > 0 ? used / total : 1}
          color={blocked ? colors.danger : low ? colors.warning : colors.success}
        />
      </View>
      <Text variant="small" tone="muted">
        {`${plural(actions, 'resposta', 'respostas')} no mês${
          limit && limit < planCredits
            ? ` · teto do escritório: ${formatCredits(limit)} de ${formatCredits(planCredits)}`
            : ''
        }.`}
      </Text>
      {blocked ? (
        <Banner tone="danger">
          Os créditos deste mês acabaram. O Assistente volta a responder no dia 1º.
        </Banner>
      ) : low ? (
        <Banner tone="warning">Restam menos de 20% dos créditos do mês.</Banner>
      ) : null}
    </View>
  );
}

function Breakdown({ usage }: { usage: AssistantUsage }) {
  return (
    <>
      <Divider />
      <CreditList
        title="Por funcionalidade"
        items={USAGE_FEATURES.map(({ key, label }) => ({ key, label, credits: usage.byFeature[key] ?? 0 }))}
      />
      <Divider />
      <CreditList
        title="Por pessoa"
        items={usage.byUser.map(({ userId, name, credits }) => ({ key: userId, label: name, credits }))}
        empty="Ninguém usou o Assistente neste mês."
      />
      {usage.failed > 0 && (
        <Text variant="small" tone="muted">
          {usage.failed === 1
            ? '1 pedido falhou e não gastou créditos.'
            : `${usage.failed} pedidos falharam e não gastaram créditos.`}
        </Text>
      )}
    </>
  );
}

function CreditList({
  title,
  items,
  empty,
}: {
  title: string;
  items: { key: string; label: string; credits: number }[];
  empty?: string;
}) {
  return (
    <View style={styles.list}>
      <Text variant="smallStrong" tone="muted" accessibilityRole="header">
        {title}
      </Text>
      {items.map(({ key, label, credits }) => (
        <View
          key={key}
          style={styles.item}
          accessible
          accessibilityLabel={`${label}: ${formatCredits(credits)}`}
        >
          <Text numberOfLines={1} style={styles.label}>
            {label}
          </Text>
          <Text>{formatCredits(credits)}</Text>
        </View>
      ))}
      {!items.length && !!empty && <Text tone="muted">{empty}</Text>}
    </View>
  );
}

function UsageSkeleton() {
  return (
    <View style={styles.list} accessible accessibilityLabel="Carregando" accessibilityState={{ busy: true }}>
      {[62, 48, 54, 40].map((width) => (
        <Skeleton key={width} width={`${width}%`} height={14} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.lg },
  balance: { gap: space.sm },
  list: { gap: space.sm },
  item: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  label: { flex: 1 },
});
