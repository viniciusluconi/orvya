import { useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CHARGE_GROUP_LABEL, CHARGE_GROUPS, CHARGE_SOURCE_LABEL, CHARGE_SOURCES } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { Kpi, KpiGrid } from '@/components/Card';
import { HeaderIcons } from '@/components/Header';
import { ListHeader, PagedList } from '@/components/Screen';
import { OptionSheet, SelectField } from '@/components/Select';
import { EmptyState, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { FilterSheet, SearchToolbar } from '@/components/Toolbar';
import { openForm } from '@/features/comum/context';
import type { Account } from '@/features/financeiro/accounts';
import { usePerms } from '@/lib/auth';
import { money, plural } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { space } from '@/theme';
import { ChargeRow } from './ChargeRow';
import { NoChargeAccount, RestrictedCharges, Waiting } from './ChargeStates';
import {
  refreshCharges,
  useChargeAccountInfo,
  useChargeAccounts,
  useCharges,
  useChargeSummary,
  type ChargeFilters,
} from './queries';
import {
  billingTypeOf,
  billingTypeOptions,
  hasPanel,
  PERIOD_LABEL,
  PERIOD_OPTIONS,
  periodRange,
  type ChargePeriod,
} from './rules';
import { useChargeActions } from './useChargeActions';

/** `/cobrancas`: situação das cobranças da conta e a listagem delas. */
export function ChargesScreen() {
  const perms = usePerms();
  const { query, accounts, main } = useChargeAccounts();
  const [chosen, setChosen] = useState<string | null>(null);
  /** Continua o mesmo ao trocar de conta, para comparar as duas. */
  const [period, setPeriod] = useState<ChargePeriod>('this-month');
  const account = accounts.find((item) => item.id === chosen) ?? main;
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Cobranças',
          headerRight: () =>
            account && (
              <HeaderIcons
                items={[
                  {
                    icon: 'plus',
                    label: 'Adicionar cobrança',
                    hidden: perms.readOnly,
                    onPress: () => openForm('/cobrancas/nova', {}, { conta: account.id }),
                  },
                ]}
              />
            ),
        }}
      />
      {!perms.can('financial.access') ? (
        <RestrictedCharges />
      ) : account ? (
        <AccountCharges
          key={account.id}
          account={account}
          accounts={accounts}
          period={period}
          onAccount={setChosen}
          onPeriod={setPeriod}
        />
      ) : query.isPending ? (
        <Waiting />
      ) : query.error ? (
        <ErrorState
          title="Não foi possível consultar as contas de cobrança."
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <NoChargeAccount />
      )}
    </>
  );
}

const CLEARED: ChargeFilters = {
  q: '',
  status: null,
  billingType: null,
  period: 'all',
  source: null,
  mine: false,
};
const STATUS_OPTIONS = [
  ...CHARGE_GROUPS.map((group) => ({ value: group as string, label: CHARGE_GROUP_LABEL[group] })),
  { value: 'OTHER', label: 'Estornadas e outras' },
];
const SOURCE_OPTIONS = CHARGE_SOURCES.map((source) => ({
  value: source as string,
  label: CHARGE_SOURCE_LABEL[source],
}));

function AccountCharges({
  account,
  accounts,
  period,
  onAccount,
  onPeriod,
}: {
  account: Account;
  accounts: Account[];
  period: ChargePeriod;
  onAccount: (id: string | null) => void;
  onPeriod: (period: ChargePeriod) => void;
}) {
  const client = useQueryClient();
  const perms = usePerms();
  const today = useToday();
  const [filters, setFilters] = useState(CLEARED);
  const [sheet, setSheet] = useState<'account' | 'period' | 'filters' | null>(null);
  const info = useChargeAccountInfo(account.id).data;
  const panel = !!info && hasPanel(info);
  const actions = useChargeActions(account.id, panel);
  const list = useCharges(account.id, filters);
  useRefetchOnFocus(list.query);

  // A pesquisa chega um instante depois da digitação: parte dos filtros de agora, e não dos de quando a pessoa digitou.
  const change = (patch: Partial<ChargeFilters>) => setFilters((current) => ({ ...current, ...patch }));
  const applied = [
    filters.status && {
      key: 'status',
      label: `Situação: ${STATUS_OPTIONS.find(({ value }) => value === filters.status)?.label}`,
      onRemove: () => change({ status: null }),
    },
    filters.billingType && {
      key: 'billingType',
      label: `Forma de pagamento: ${billingTypeOf(filters.billingType)}`,
      onRemove: () => change({ billingType: null }),
    },
    filters.period !== 'all' && {
      key: 'period',
      label: `Vencimento: ${PERIOD_LABEL[filters.period]}`,
      onRemove: () => change({ period: 'all' }),
    },
    filters.source && {
      key: 'source',
      label: `Origem: ${SOURCE_OPTIONS.find(({ value }) => value === filters.source)?.label}`,
      onRemove: () => change({ source: null }),
    },
    filters.mine && { key: 'mine', label: 'Minhas cobranças', onRemove: () => change({ mine: false }) },
  ].filter((item) => !!item);
  const filtered = applied.length > 0 || !!filters.q;
  const unused = !filtered && list.first?.existing === 0;
  const cancel = (charge: Parameters<typeof actions.cancel>[0]) =>
    void (charge.carnet ? actions.cancelCarnet(charge.carnet.id) : actions.cancel(charge));

  return (
    <>
      <PagedList
        testID="cobrancas"
        list={list}
        onRefresh={() =>
          refreshCharges(client, account.id, [periodRange(period, today), periodRange(filters.period, today)])
        }
        header={
          <ListHeader>
            <View style={styles.controls}>
              {accounts.length > 1 && (
                <Button
                  title={account.name}
                  accessibilityLabel={`Conta: ${account.name}`}
                  variant="neutral"
                  menu
                  style={styles.control}
                  onPress={() => setSheet('account')}
                />
              )}
              <Button
                title={PERIOD_LABEL[period]}
                accessibilityLabel={`Período: ${PERIOD_LABEL[period]}`}
                icon="calendar"
                variant="neutral"
                menu
                onPress={() => setSheet('period')}
              />
            </View>
            {!!info?.environment && info.environment !== 'PRODUCTION' && (
              <Badge tone="warning">Conta de teste — cobranças sem valor real</Badge>
            )}
            <Summary
              accountId={account.id}
              period={period}
              quiet={list.query.isError && !list.first}
              onOpen={(status) => setFilters({ ...CLEARED, status, period })}
            />
            <SearchToolbar
              term={filters.q}
              onSearch={(q) => change({ q })}
              placeholder="Buscar cobranças"
              filterCount={applied.length}
              onFilter={() => setSheet('filters')}
              applied={applied}
            />
            {!!list.total && (
              <Text tone="muted">
                {`${plural(list.total, 'cobrança', 'cobranças')} · ${money(list.first?.totalValue)}`}
              </Text>
            )}
          </ListHeader>
        }
        renderItem={(charge) => (
          <ChargeRow accountId={account.id} charge={charge} onCancel={perms.readOnly ? undefined : cancel} />
        )}
        empty={
          unused ? (
            <EmptyState
              compact
              illustration="charges"
              title="Nenhuma cobrança emitida"
              action={
                perms.readOnly
                  ? undefined
                  : {
                      label: 'Adicionar cobrança',
                      onPress: () => openForm('/cobrancas/nova', {}, { conta: account.id }),
                    }
              }
            />
          ) : (
            <EmptyState
              compact
              title="Nenhuma cobrança encontrada"
              description={filtered ? 'Verifique os filtros selecionados.' : undefined}
            />
          )
        }
      />
      <OptionSheet
        open={sheet === 'account'}
        onClose={() => setSheet(null)}
        title="Conta de cobrança"
        value={account.id}
        options={accounts.map(({ id, name }) => ({ value: id, label: name }))}
        onSelect={onAccount}
      />
      <OptionSheet
        open={sheet === 'period'}
        onClose={() => setSheet(null)}
        title="Período do vencimento"
        value={period}
        options={PERIOD_OPTIONS}
        onSelect={(next) => next && onPeriod(next)}
      />
      <FilterSheet
        open={sheet === 'filters'}
        onClose={() => setSheet(null)}
        title="Filtros das cobranças"
        initial={filters}
        cleared={{ ...CLEARED, q: filters.q }}
        onApply={({ q: _typed, ...next }) => change(next)}
      >
        {(draft, set) => (
          <>
            <SelectField
              label="Situação"
              value={draft.status}
              options={STATUS_OPTIONS}
              clearLabel="Todas as situações"
              onChange={(status) => set({ status })}
            />
            <SelectField<string>
              label="Forma de pagamento"
              value={draft.billingType}
              options={billingTypeOptions(info)}
              clearLabel="Todas as formas"
              onChange={(billingType) => set({ billingType })}
            />
            <SelectField
              label="Vencimento"
              value={draft.period}
              options={PERIOD_OPTIONS}
              onChange={(next) => set({ period: next ?? 'all' })}
            />
            {panel && (
              <SelectField
                label="Origem"
                value={draft.source}
                options={SOURCE_OPTIONS}
                clearLabel="Todas as origens"
                onChange={(source) => set({ source })}
              />
            )}
            <SelectField
              label="Exibir"
              value={draft.mine ? 'mine' : 'all'}
              options={[
                { value: 'all', label: 'Todas as cobranças' },
                { value: 'mine', label: 'Minhas cobranças' },
              ]}
              onChange={(next) => set({ mine: next === 'mine' })}
            />
          </>
        )}
      </FilterSheet>
      {actions.sheet}
    </>
  );
}

const TONE = { RECEIVED: 'success', CONFIRMED: 'default', PENDING: 'warning', OVERDUE: 'danger' } as const;

/** Situação das cobranças que vencem no período. Tocar numa delas mostra a lista só com aquela situação. */
function Summary({
  accountId,
  period,
  quiet,
  onOpen,
}: {
  accountId: string;
  period: ChargePeriod;
  /** A lista também falhou e já mostra o motivo: um aviso só. */
  quiet: boolean;
  onOpen: (group: string) => void;
}) {
  const query = useChargeSummary(accountId, period);
  useRefetchOnFocus(query);
  const { data, error, refetch } = query;
  if (!data && error)
    return quiet ? null : <ErrorState compact error={error} onRetry={() => void refetch()} />;
  return (
    <KpiGrid>
      {CHARGE_GROUPS.map((group) => {
        const totals = data?.groups[group];
        return (
          <Kpi
            key={group}
            label={CHARGE_GROUP_LABEL[group]}
            value={money(totals?.value)}
            hint={totals ? plural(totals.count, 'cobrança', 'cobranças') : ' '}
            share={totals?.share ?? 0}
            tone={TONE[group]}
            loading={!data}
            arrow={false}
            onPress={totals?.count ? () => onOpen(group) : undefined}
          />
        );
      })}
    </KpiGrid>
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  control: { maxWidth: '100%', flexShrink: 1 },
});
