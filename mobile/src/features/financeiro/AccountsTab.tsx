import { StyleSheet, View } from 'react-native';
import { ACCOUNT_KIND_LABEL, formatBRL } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { Row } from '@/components/Row';
import { GroupedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { useRefetchOnFocus } from '@/lib/lists';
import { space } from '@/theme';
import { useAccounts, type Account } from './accounts';
import { isNegative } from './money';

/** Contas e saldos, só para consulta: cadastro e configuração ficam no web. */
export function AccountsTab() {
  const accounts = useAccounts();
  useRefetchOnFocus(accounts);
  return (
    <GroupedList
      sections={accounts.data?.length ? [{ key: 'contas', title: 'Contas', data: accounts.data }] : []}
      loading={accounts.isPending}
      error={accounts.data ? null : accounts.error}
      onRefresh={() => accounts.refetch()}
      renderHeader={() => <View style={styles.top} />}
      renderItem={(account) => <AccountRow account={account} />}
      empty={<EmptyState illustration="bank" title="Nenhuma conta cadastrada" />}
    />
  );
}

function AccountRow({ account }: { account: Account }) {
  const bank =
    account.kind === 'CHECKING'
      ? [
          account.bankCode,
          account.agency && `Ag. ${account.agency}`,
          account.accountNumber && `C/C ${account.accountNumber}`,
        ]
          .filter(Boolean)
          .join(' · ') || ACCOUNT_KIND_LABEL.CHECKING
      : ACCOUNT_KIND_LABEL.OTHER;
  const balance = formatBRL(account.balance);
  const forecast = `previsto ${formatBRL(account.forecastBalance)}`;
  const badges = [
    account.isActive ? 'Ativa' : 'Inativa',
    account.isDefault && 'Padrão',
    account.chargeEnabled && 'Emite cobranças',
  ].filter((label) => label !== false);
  return (
    <View
      accessible
      accessibilityLabel={[account.name, ...badges, bank, `saldo ${balance}`, forecast].join(', ')}
    >
      <Row
        trailing={
          <View style={styles.values}>
            <Text variant="medium" tone={isNegative(account.balance) ? 'danger' : 'default'}>
              {balance}
            </Text>
            <Text variant="small" tone="muted" align="right">
              {forecast}
            </Text>
          </View>
        }
      >
        <Text variant="strong" numberOfLines={2}>
          {account.name}
        </Text>
        <Text variant="small" tone="muted">
          {bank}
        </Text>
        <View style={styles.badges}>
          <Badge tone={account.isActive ? 'success' : 'neutral'}>
            {account.isActive ? 'Ativa' : 'Inativa'}
          </Badge>
          {account.isDefault && <Badge tone="primary">Padrão</Badge>}
          {account.chargeEnabled && <Badge tone="info">Emite cobranças</Badge>}
        </View>
      </Row>
    </View>
  );
}

const styles = StyleSheet.create({
  // O respiro entre as abas e a primeira conta.
  top: { height: space.md },
  values: { alignItems: 'flex-end', gap: 2, maxWidth: '46%' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + 2, paddingTop: space.xs },
});
