import { useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Fragment, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BILL_STATUS_LABEL, formatBRL } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card, DetailsCard, Divider } from '@/components/Card';
import { HeaderIcons } from '@/components/Header';
import type { MenuContent } from '@/components/Menu';
import { ScrollScreen } from '@/components/Screen';
import { Banner, EmptyState, QueryView } from '@/components/States';
import { Page } from '@/components/Surface';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { openFile, shareFile } from '@/lib/files';
import { date } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { space } from '@/theme';
import { BILL_TONE, billAbilities, billKey, isOpenBill, useBill, type BillDetail } from './bills';
import { ChargeSection } from './ChargeSection';
import { hasActiveCharge, isOpenCharge } from './charges';
import { DetailSkeleton } from './DetailSkeleton';
import { LinkValue } from './LinkValue';
import { SettleSheet, type SettleValues } from './SettleSheet';
import { useFinancialAction, type FinancialActions } from './useFinancialAction';

/** Fatura emitida: valor a receber, itens, retenções, cobrança do cliente e o PDF. */
export function BillScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const perms = usePerms();
  const toast = useToast();
  const client = useQueryClient();
  const action = useFinancialAction();
  const { busy, run } = action;
  const query = useBill(id);
  useRefetchOnFocus(query);
  const [paying, setPaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const bill = query.data;
  const can = bill && billAbilities(bill, perms.readOnly);
  const path = `/financial/bills/${id}`;

  const pdf = async (deliver: typeof openFile, number: number, layout: 'grouped' | 'separated') => {
    setPreparing(true);
    try {
      await deliver({
        path: `${path}/pdf`,
        query: { layout },
        name: `fatura-${number}.pdf`,
        title: `Fatura nº ${number}`,
      });
    } catch (error) {
      toast.error(error);
    } finally {
      setPreparing(false);
    }
  };

  const change = (action: 'mark-paid' | 'reopen' | 'cancel', loading: string, done: string, body?: object) =>
    run({
      loading,
      done,
      send: () => api.post<BillDetail>(`${path}/${action}`, body),
      onDone: (saved) => client.setQueryData(billKey(id), saved),
    });
  const pay = (values: SettleValues) =>
    change('mark-paid', 'Marcando fatura como paga…', 'Fatura marcada como paga.', values);
  const reopen = async (number: number) => {
    const agreed = await confirm({
      title: `Desfazer pagamento da fatura nº ${number}?`,
      message: 'A fatura voltará a ficar em aberto. O dinheiro já recebido não é devolvido ao cliente.',
      confirmLabel: 'Desfazer pagamento',
    });
    if (agreed) await change('reopen', 'Desfazendo pagamento…', 'Pagamento desfeito.');
  };
  const cancel = async (number: number) => {
    const agreed = await confirm({
      title: `Cancelar a fatura nº ${number}?`,
      message:
        'Os itens voltam para "A faturar" e o lançamento a receber é excluído. O número não será reutilizado.',
      confirmLabel: 'Cancelar fatura',
      cancelLabel: 'Voltar',
      destructive: true,
    });
    if (agreed)
      await change('cancel', 'Cancelando fatura…', 'Fatura cancelada. Os itens voltaram para "A faturar".');
  };

  const moreOf = ({ number }: BillDetail): MenuContent => ({
    actions: [
      {
        label: 'Compartilhar PDF',
        icon: 'share-alt',
        onPress: () => void pdf(shareFile, number, 'grouped'),
      },
      {
        label: 'PDF separado por tipo',
        icon: 'file-alt',
        onPress: () => void pdf(openFile, number, 'separated'),
      },
      {
        label: 'Desfazer pagamento',
        icon: 'undo',
        hidden: !can?.reopen,
        onPress: () => void reopen(number),
      },
      {
        label: 'Cancelar fatura',
        icon: 'times-circle',
        destructive: true,
        hidden: !can?.cancel,
        onPress: () => void cancel(number),
      },
    ],
  });

  return (
    <Page grouped>
      <Stack.Screen
        options={{
          title: bill ? `Fatura nº ${bill.number}` : 'Fatura',
          headerRight: () =>
            bill ? (
              <HeaderIcons
                items={[{ icon: 'ellipsis-h', label: 'Mais ações', disabled: busy, menu: moreOf(bill) }]}
              />
            ) : null,
        }}
      />
      <QueryView query={query} loading={<DetailSkeleton />}>
        {(data) => (
          <Content
            bill={data}
            path={path}
            action={action}
            preparing={preparing}
            onRefresh={() => query.refetch()}
            onOpenPdf={() => void pdf(openFile, data.number, 'grouped')}
            onPay={() => setPaying(true)}
          />
        )}
      </QueryView>
      {bill && (
        <SettleSheet
          open={paying}
          title={`Marcar a fatura nº ${bill.number} como paga`}
          confirmLabel="Marcar como paga"
          account={bill.entry?.account ?? null}
          onClose={() => setPaying(false)}
          onConfirm={pay}
        />
      )}
    </Page>
  );
}

function Content({
  bill,
  path,
  action,
  preparing,
  onRefresh,
  onOpenPdf,
  onPay,
}: {
  bill: BillDetail;
  path: string;
  action: FinancialActions;
  /** O PDF está sendo gerado. */
  preparing: boolean;
  onRefresh: () => Promise<unknown>;
  onOpenPdf: () => void;
  onPay: () => void;
}) {
  const { readOnly } = usePerms();
  const can = billAbilities(bill, readOnly);
  // Como no lançamento: a cobrança que já existia vem antes dos dados; a emitida aqui fica onde a pessoa tocou.
  const [chargeFirst] = useState(() => isOpenCharge(bill));
  const charge = (
    <ChargeSection
      path={path}
      record={bill}
      value={bill.netValue}
      accountId={bill.entry?.accountId ?? null}
      canIssue={can.issueCharge}
      canCancel={can.cancelCharge}
      action={action}
      onChanged={onRefresh}
    />
  );
  return (
    <ScrollScreen
      onRefresh={onRefresh}
      footer={
        can.pay ? (
          <Button
            title="Marcar como paga"
            icon="check"
            size="lg"
            style={styles.fill}
            disabled={action.busy}
            onPress={onPay}
          />
        ) : undefined
      }
    >
      <View style={styles.hero}>
        <Text variant="title" accessibilityRole="header" selectable>
          {bill.client.name}
        </Text>
        <Text variant="section" selectable>
          {formatBRL(bill.netValue)}
        </Text>
        <View style={styles.status}>
          <Badge tone={BILL_TONE[bill.status]}>{BILL_STATUS_LABEL[bill.status]}</Badge>
          <Text tone="muted">{`Vencimento ${date(bill.dueDate)}`}</Text>
        </View>
      </View>
      {isOpenBill(bill) && hasActiveCharge(bill) && (
        <Banner>
          Esta fatura tem uma cobrança em aberto. Ela será baixada quando o pagamento for confirmado.
        </Banner>
      )}
      <Button
        title="Abrir PDF"
        icon="file-pdf"
        variant="neutral"
        size="lg"
        loading={preparing}
        onPress={onOpenPdf}
      />
      {chargeFirst && charge}
      <DetailsCard
        items={[
          {
            label: 'Cliente',
            value: <LinkValue href={`/contatos/${bill.client.id}`}>{bill.client.name}</LinkValue>,
          },
          { label: 'Emissão', value: date(bill.issueDate) },
          { label: 'Pagamento', value: date(bill.paidAt) },
          { label: 'Conta', value: bill.entry?.account.name },
        ]}
      />
      <Items bill={bill} />
      <Totals bill={bill} />
      {!!bill.notes && (
        <Card title="Observações">
          <Text selectable>{bill.notes}</Text>
        </Card>
      )}
      {!chargeFirst && charge}
    </ScrollScreen>
  );
}

function Items({ bill }: { bill: BillDetail }) {
  const items = [
    ...bill.honoraries.map((item) => ({ ...item, type: 'Honorário', day: item.dueDate })),
    ...bill.expenses.map((item) => ({ ...item, type: 'Despesa', day: item.date })),
  ];
  return (
    <Card title="Itens da fatura" style={items.length > 0 && styles.items}>
      {items.length ? (
        items.map((item, index) => (
          <Fragment key={item.id}>
            {index > 0 && <Divider />}
            <View style={styles.item} accessible>
              <View style={styles.itemText}>
                <Text>{item.description}</Text>
                {item.matter && (
                  <Text variant="small" tone="muted">
                    {item.matter.title}
                  </Text>
                )}
                <Text variant="small" tone="muted">
                  {[item.type, date(item.day)].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <Text>{formatBRL(item.value)}</Text>
            </View>
          </Fragment>
        ))
      ) : (
        <EmptyState
          compact
          illustration="invoice"
          title="Os itens desta fatura foram devolvidos para A faturar"
        />
      )}
    </Card>
  );
}

/** Os números são os do servidor: as retenções não são recalculadas aqui. */
function Totals({ bill }: { bill: BillDetail }) {
  const taxes = bill.taxes?.items.filter((tax) => tax.applied) ?? [];
  return (
    <Card title="Totais">
      <View style={styles.totals}>
        <Total label="Valor bruto" value={formatBRL(bill.grossValue)} />
        {taxes.map((tax) => (
          <Total
            key={tax.name}
            label={`Retenção ${tax.name} (${String(tax.pct).replace('.', ',')}%)`}
            value={`− ${formatBRL(tax.value)}`}
          />
        ))}
        {bill.taxes?.simplesNacional && <Text tone="muted">Sem retenções (Simples Nacional)</Text>}
        <Divider />
        <Total strong label="Valor líquido" value={formatBRL(bill.netValue)} />
      </View>
    </Card>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const variant = strong ? 'heading' : 'body';
  return (
    <View style={styles.total} accessible>
      <Text variant={variant} style={styles.fill}>
        {label}
      </Text>
      <Text variant={variant}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hero: { gap: space.xs, paddingBottom: space.xs },
  status: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
    paddingTop: space.xs,
  },
  // As linhas já têm o respiro delas.
  items: { gap: space.xs, paddingBottom: space.xs + 2 },
  item: { flexDirection: 'row', gap: space.md, paddingVertical: space.sm + 2 },
  itemText: { flex: 1, gap: 2 },
  totals: { gap: space.sm },
  total: { flexDirection: 'row', gap: space.md },
});
