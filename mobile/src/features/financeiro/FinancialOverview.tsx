import { useQueries, useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CHARGE_GROUP_LABEL, CHARGE_GROUPS, formatBRL, type ChargeGroup } from '@orvya/shared';
import { IconButton } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { Kpi, KpiGrid } from '@/components/Card';
import { RadioGroup } from '@/components/Field';
import { Banner, ErrorState } from '@/components/States';
import { Segmented } from '@/components/Tabs';
import { api } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { endOfWeek, monthOf, startOfWeek } from '@/lib/calendar';
import { plural } from '@/lib/format';
import { storage } from '@/lib/storage';
import { space } from '@/theme';
import { balanceOf, useAccounts, type Account } from './accounts';
import { neutralError, SLOW_CHARGES } from './charges';
import { monthRange, monthTotals, type EntriesPage } from './entries';
import { isNegative, sameMoney, shareOf, sumMoney } from './money';

type Topic = 'FINANCIAL' | 'CHARGES';
type Period = 'DAY' | 'WEEK' | 'MONTH';

interface Preferences {
  topic: Topic;
  period: Period;
  visible: boolean;
}

const TOPICS: { value: Topic; label: string }[] = [
  { value: 'FINANCIAL', label: 'Financeiro' },
  { value: 'CHARGES', label: 'Cobranças' },
];
const PERIODS: { value: Period; label: string }[] = [
  { value: 'DAY', label: 'Dia' },
  { value: 'WEEK', label: 'Semana' },
  { value: 'MONTH', label: 'Mês' },
];

/** Soma e quantidade de cada situação (GET /financial/charges/summary). */
interface ChargeSummary {
  groups: Record<ChargeGroup, { value: string; netValue: string; count: number }>;
}
const GROUP_TONE = {
  RECEIVED: 'success',
  CONFIRMED: 'default',
  PENDING: 'warning',
  OVERDUE: 'danger',
} as const;

const go = (href: string) => router.push(href as Href);

/**
 * Bloco "Financeiro | Cobranças" do Início, com os valores escondidos até a pessoa pedir. Só para quem tem o financeiro; a
 * escolha de cada pessoa fica guardada neste aparelho, por escritório.
 */
export function FinancialOverview() {
  const me = useMe();
  const perms = usePerms();
  if (!perms.can('financial.access')) return null;
  const owner = `financeiro.inicio.${me.user.id}.${me.tenant?.id ?? ''}`;
  return <Overview key={owner} owner={owner} />;
}

function Overview({ owner }: { owner: string }) {
  const [preferences, setPreferences] = useState<Preferences>(() => ({
    topic: 'FINANCIAL',
    period: 'WEEK',
    visible: false,
    ...storage.get<Partial<Preferences>>(owner),
  }));
  const { topic, period, visible } = preferences;
  const change = (patch: Partial<Preferences>) => {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    storage.set(owner, next);
  };
  const accounts = useAccounts();
  const charging = accounts.data?.filter((account) => account.chargeEnabled && account.isActive);
  const unavailable = topic === 'CHARGES' && charging?.length === 0;
  return (
    <View style={styles.block}>
      <View style={styles.bar}>
        <Segmented
          items={TOPICS}
          value={topic}
          onChange={(next) => change({ topic: next })}
          accessibilityLabel="Visão do bloco"
          style={styles.topics}
        />
        {!unavailable && (
          <IconButton
            icon={visible ? 'eye' : 'eye-slash'}
            label={visible ? 'Ocultar valores em reais' : 'Mostrar valores em reais'}
            variant="neutral"
            iconSize={18}
            onPress={() => change({ visible: !visible })}
          />
        )}
      </View>
      {unavailable ? (
        <Banner title="Nenhuma conta emite cobranças">
          O administrador do escritório pode ativar as cobranças pelo computador.
        </Banner>
      ) : topic === 'FINANCIAL' ? (
        <MonthFigures accounts={accounts} visible={visible} />
      ) : (
        <>
          <RadioGroup inline value={period} options={PERIODS} onChange={(next) => change({ period: next })} />
          <ChargeFigures accounts={accounts} charging={charging ?? []} period={period} visible={visible} />
        </>
      )}
    </View>
  );
}

type AccountsQuery = ReturnType<typeof useAccounts>;

/** Um número do bloco: escondido, a tela mostra pontos e a leitura em voz alta diz que o valor está oculto. */
function Figure({
  label,
  value,
  hint,
  visible,
  loading,
  ...kpi
}: Pick<Parameters<typeof Kpi>[0], 'tone' | 'share' | 'onPress' | 'style'> & {
  label: string;
  value: string;
  hint: string;
  visible: boolean;
  loading: boolean;
}) {
  return (
    <Kpi
      {...kpi}
      arrow={false}
      label={label}
      value={visible ? formatBRL(value) : 'R$ ••••••'}
      // Durante a carga a linha fica em branco, para o cartão não mudar de altura.
      hint={loading ? ' ' : hint}
      loading={loading}
      accessibilityLabel={
        loading ? `${label}, carregando` : `${label}: ${visible ? formatBRL(value) : 'valor oculto'}, ${hint}`
      }
    />
  );
}

/** Saldo das contas e os totais do mês, os mesmos de Financeiro › Lançamentos. */
function MonthFigures({ accounts, visible }: { accounts: AccountsQuery; visible: boolean }) {
  const perms = usePerms();
  const range = monthRange(monthOf(useToday()));
  const entries = useQuery({
    queryKey: ['financial', 'entries', 'totals', range],
    // Um lançamento basta: os totais vêm do período inteiro.
    queryFn: ({ signal }) => api.get<EntriesPage>('/financial/entries', { ...range, limit: 1 }, { signal }),
  });
  const failed = [accounts, entries].filter((query) => query.data === undefined && query.isError);
  if (failed.length)
    return (
      <ErrorState
        compact
        title="Não foi possível carregar o financeiro."
        error={failed[0].error}
        onRetry={() => failed.forEach((query) => void query.refetch())}
      />
    );
  const loading = !accounts.data || !entries.data;
  const { count, balance, forecast } = balanceOf(accounts.data);
  return (
    <KpiGrid>
      {[
        <Figure
          key="Saldo"
          label="Saldo"
          value={balance}
          hint={
            visible && !sameMoney(forecast, balance)
              ? `${formatBRL(forecast)} previsto`
              : plural(count, 'conta', 'contas')
          }
          tone={isNegative(balance) ? 'danger' : 'default'}
          visible={visible}
          loading={loading}
          onPress={perms.feature('financial') ? () => go('/financeiro?aba=contas') : undefined}
        />,
        ...monthTotals(entries.data?.totals).map(({ label, value, hint, share, tone }) => (
          <Figure
            key={label}
            {...{ label, value, hint, share, tone, visible, loading }}
            onPress={() => go('/financeiro?aba=lancamentos')}
          />
        )),
      ]}
    </KpiGrid>
  );
}

function periodRange(period: Period, today: string) {
  if (period === 'DAY') return { from: today, to: today };
  if (period === 'WEEK') return { from: startOfWeek(today), to: endOfWeek(today) };
  return monthRange(monthOf(today));
}

/** Cobranças com vencimento no período, somadas entre as contas que emitem. */
function ChargeFigures({
  accounts,
  charging,
  period,
  visible,
}: {
  accounts: AccountsQuery;
  charging: Account[];
  period: Period;
  visible: boolean;
}) {
  const range = periodRange(period, useToday());
  const summaries = useQueries({
    queries: charging.map((account) => ({
      queryKey: ['financial', 'charges', 'summary', { accountId: account.id, ...range }],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<ChargeSummary>(
          '/financial/charges/summary',
          { accountId: account.id, ...range },
          { signal, timeout: SLOW_CHARGES },
        ),
    })),
  });
  const failed = [accounts, ...summaries].filter((query) => query.data === undefined && query.isError);
  if (failed.length)
    return (
      <ErrorState
        compact
        title="Não foi possível carregar as cobranças."
        error={neutralError(failed[0].error)}
        onRetry={() => failed.forEach((query) => void query.refetch())}
      />
    );
  const loading = !accounts.data || summaries.some((summary) => !summary.data);
  const groups = CHARGE_GROUPS.map((group) => {
    const parts = summaries.flatMap((summary) => (summary.data ? [summary.data.groups[group]] : []));
    return {
      group,
      value: sumMoney(parts.map((part) => part.value)),
      net: sumMoney(parts.map((part) => part.netValue)),
      count: parts.reduce((sum, part) => sum + part.count, 0),
    };
  });
  const total = sumMoney(groups.map((group) => group.value));
  return (
    <KpiGrid>
      {groups.map(({ group, value, net, count }) => (
        <Figure
          key={group}
          label={CHARGE_GROUP_LABEL[group]}
          value={value}
          hint={
            visible && !sameMoney(net, value)
              ? `${formatBRL(net)} líquido`
              : plural(count, 'cobrança', 'cobranças')
          }
          tone={GROUP_TONE[group]}
          share={shareOf(value, total)}
          visible={visible}
          loading={loading}
          onPress={() => go('/cobrancas')}
        />
      ))}
    </KpiGrid>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.md },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  topics: { flexShrink: 1, flexBasis: 220 },
});
