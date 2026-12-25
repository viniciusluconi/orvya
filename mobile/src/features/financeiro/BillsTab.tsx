import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BILL_STATUS_LABEL, formatBRL } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { Row } from '@/components/Row';
import { ListHeader, PagedList } from '@/components/Screen';
import { SelectField } from '@/components/Select';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { FilterSheet, SearchToolbar } from '@/components/Toolbar';
import { api } from '@/lib/api';
import { date, plural } from '@/lib/format';
import { useCursorList, useRefetchOnFocus, type CursorPage } from '@/lib/lists';
import { normalizeText } from '@/lib/text';
import { space } from '@/theme';
import { BILL_TONE, type Bill, type BillsList, type BillStatus } from './bills';
import { chargeStatusLabel } from './charges';
import { sameMoney } from './money';
import { MonthNav } from './MonthNav';

interface BillFilters {
  q: string;
  status: BillStatus | null;
}
export const NO_BILL_FILTERS: BillFilters = { q: '', status: null };

const STATUS_OPTIONS = Object.entries(BILL_STATUS_LABEL).map(([value, label]) => ({
  value: value as BillStatus,
  label,
}));

/** Faturas emitidas no mês, com o que já foi pago. */
export function BillsTab({
  month,
  onMonth,
  filters,
  onFilters,
}: {
  month: string;
  onMonth: (month: string) => void;
  filters: BillFilters;
  onFilters: (filters: BillFilters) => void;
}) {
  const [filtering, setFiltering] = useState(false);
  const { q, status } = filters;
  const list = useCursorList<Bill, CursorPage<Bill> & BillsList>({
    queryKey: ['financial', 'bills', month, status],
    // O servidor devolve o mês inteiro de uma vez.
    fetchPage: async (_cursor, signal) => ({
      ...(await api.get<BillsList>('/financial/bills', { month, status }, { signal })),
      nextCursor: null,
    }),
    keepPrevious: false,
  });
  useRefetchOnFocus(list.query);
  // Como no web, a pesquisa é na lista do mês: parte do nome ou o número exato.
  const term = normalizeText(q);
  const bills = term
    ? list.items.filter(
        ({ client, number }) => normalizeText(client.name).includes(term) || String(number) === term,
      )
    : list.items;
  const totals = list.first?.totals;
  return (
    <View style={styles.screen}>
      <MonthNav month={month} onChange={onMonth} />
      <PagedList
        key={month}
        list={{ ...list, items: bills }}
        header={
          <ListHeader>
            <SearchToolbar
              term={q}
              onSearch={(next) => onFilters({ ...filters, q: next })}
              searchLabel="Pesquisar faturas"
              filterCount={status ? 1 : 0}
              onFilter={() => setFiltering(true)}
              applied={
                status
                  ? [
                      {
                        key: 'status',
                        label: `Situação: ${BILL_STATUS_LABEL[status]}`,
                        onRemove: () => onFilters({ ...filters, status: null }),
                      },
                    ]
                  : []
              }
            />
            {totals && list.items.length > 0 && (
              <Text tone="muted" style={styles.count}>
                {[
                  plural(list.items.length, 'fatura', 'faturas'),
                  `${formatBRL(totals.net)} líquido`,
                  `${formatBRL(totals.paid)} pago`,
                ].join(' · ')}
              </Text>
            )}
          </ListHeader>
        }
        renderItem={(bill) => <BillRow bill={bill} />}
        empty={
          q || status ? (
            <EmptyState
              illustration="invoice"
              title="Nenhuma fatura encontrada"
              description="Verifique os filtros selecionados."
            />
          ) : (
            <EmptyState
              illustration="invoice"
              title="Nenhuma fatura emitida neste mês"
              description="As faturas são geradas pelo Orvya no computador e aparecem aqui."
            />
          )
        }
      />
      <FilterSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        title="Filtros das faturas"
        initial={filters}
        cleared={{ ...NO_BILL_FILTERS, q }}
        onApply={onFilters}
      >
        {(draft, change) => (
          <SelectField
            label="Situação"
            clearLabel="Todas as situações"
            value={draft.status}
            options={STATUS_OPTIONS}
            onChange={(next) => change({ status: next })}
          />
        )}
      </FilterSheet>
    </View>
  );
}

function BillRow({ bill }: { bill: Bill }) {
  const when = bill.paidAt ? `paga em ${date(bill.paidAt)}` : `vence em ${date(bill.dueDate)}`;
  const charge = bill.chargeStatus && `Cobrança: ${chargeStatusLabel(bill.chargeStatus)}`;
  const gross = !sameMoney(bill.netValue, bill.grossValue) && `bruto ${formatBRL(bill.grossValue)}`;
  return (
    <Row
      onPress={() => router.push(`/financeiro/faturas/${bill.id}` as Href)}
      accessibilityLabel={[
        `Fatura nº ${bill.number}`,
        bill.client.name,
        formatBRL(bill.netValue),
        gross,
        BILL_STATUS_LABEL[bill.status],
        when,
        charge,
      ]
        .filter(Boolean)
        .join(', ')}
      trailing={
        <View style={styles.trailing}>
          <Text variant="medium">{formatBRL(bill.netValue)}</Text>
          {gross && (
            <Text variant="small" tone="muted" align="right">
              {gross}
            </Text>
          )}
          <Badge tone={BILL_TONE[bill.status]} style={styles.end}>
            {BILL_STATUS_LABEL[bill.status]}
          </Badge>
        </View>
      }
    >
      <Text variant="strong" numberOfLines={2}>
        {bill.client.name}
      </Text>
      <Text>{`Fatura nº ${bill.number}`}</Text>
      <Text variant="small" tone="muted">
        {bill.status === 'CANCELED' ? `emitida em ${date(bill.issueDate)}` : when}
      </Text>
      {charge && (
        <Badge tone="info" wrap>
          {charge}
        </Badge>
      )}
    </Row>
  );
}

const styles = StyleSheet.create({
  // À frente das abas: a sombra e o esmaecido delas cairiam sobre os botões do mês.
  screen: { flex: 1, zIndex: 2 },
  // Alinhado com o texto das linhas do bloco.
  count: { paddingHorizontal: space.lg },
  trailing: { alignItems: 'flex-end', gap: space.xs, maxWidth: '46%' },
  end: { alignSelf: 'flex-end' },
});
