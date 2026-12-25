import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Card } from '@/components/Card';
import { SkeletonRows } from '@/components/Loading';
import { ListHeader, PagedList } from '@/components/Screen';
import { EmptyState, ErrorState } from '@/components/States';
import { Segmented } from '@/components/Tabs';
import { useAddMenu } from '@/features/comum/addActions';
import type { RecordRef } from '@/features/comum/context';
import { usePerms } from '@/lib/auth';
import { date, money } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { space } from '@/theme';
import { ExpenseRow, feeHref, HonoraryRow } from './FeeRow';
import { MoneyRow } from './MoneyRow';
import { useBillingSummary, useContactFees, useFees } from './queries';
import { statusOf } from './rules';
import { Totals, type Total } from './Totals';
import type { ContactExpense, ContactHonorary, Expense, ExpenseType, FeeKind, Honorary } from './types';

/**
 * Honorários ou despesas de um contato, com os totais e "Adicionar". Ocupa a área que recebe e rola sozinho. Só para quem
 * tem `honoraries.access`.
 */
export function ContactFeesPanel({ contact, kind }: { contact: RecordRef; kind: FeeKind }) {
  return kind === 'honoraries' ? (
    <ContactHonoraries contact={contact} />
  ) : (
    <ContactExpenses contact={contact} />
  );
}

function AddFee({ kind, contact }: { kind: FeeKind; contact: RecordRef }) {
  const add = useAddMenu([kind === 'honoraries' ? 'HONORARY' : 'EXPENSE'], { contact });
  if (!add.available) return null;
  return (
    <Button
      title={kind === 'honoraries' ? 'Adicionar honorário' : 'Adicionar despesa'}
      icon="plus"
      variant="neutral"
      style={styles.add}
      {...add.button}
    />
  );
}

function ContactHonoraries({ contact }: { contact: RecordRef }) {
  const summary = useBillingSummary(contact.id);
  const list = useContactFees(contact.id, 'honoraries');
  useRefetchOnFocus(summary);
  useRefetchOnFocus(list.query);
  const totals: Total[] = [
    { label: 'Total lançado (bruto)', value: summary.data?.honoraries.gross },
    {
      label: 'Total faturado-recebido (líquido)',
      value: summary.data?.honoraries.billedReceivedNet,
      tone: 'success',
    },
    { label: 'Total a faturar (líquido)', value: summary.data?.honoraries.toBillNet },
  ];
  return (
    <PagedList<ContactHonorary>
      list={list}
      onRefresh={() => Promise.all([summary.refetch(), list.query.refetch()])}
      header={
        <ListHeader>
          <Totals items={totals} loading={summary.isPending} />
          <AddFee kind="honoraries" contact={contact} />
        </ListHeader>
      }
      renderItem={(item) => (
        <MoneyRow
          title={item.description}
          lines={[item.matterTitle, item.responsibleName && `Responsável: ${item.responsibleName}`]}
          meta={item.dueDate && `Vencimento ${date(item.dueDate)}`}
          value={item.value ? money(item.value) : '—'}
          note={item.receivedValue && `Recebido ${money(item.receivedValue)}`}
          noteTone="success"
          badge={statusOf('honoraries', item.status)}
          onPress={() => router.push(feeHref('honoraries', item.id))}
        />
      )}
      empty={<EmptyState compact illustration="finance" title="Nenhum honorário encontrado" />}
    />
  );
}

function ContactExpenses({ contact }: { contact: RecordRef }) {
  const [chosen, setType] = useState<ExpenseType | null>(null);
  const summary = useBillingSummary(contact.id);
  const list = useContactFees(contact.id, 'expenses');
  useRefetchOnFocus(summary);
  useRefetchOnFocus(list.query);
  const ofType = (type: ExpenseType) => list.items.filter((item) => item.kind === type);
  const advances = summary.data?.advances;
  const totals: Total[] = [
    { label: 'Total adiantado', value: advances?.advanced },
    { label: 'Total utilizado', value: advances?.used },
    {
      label: 'Saldo',
      value: advances?.balance,
      tone: Number(advances?.balance ?? 0) < 0 ? 'danger' : 'success',
    },
  ];
  // Como no web, começa pelos adiantamentos; sem nenhum, abre logo no que o contato tem.
  const type = chosen ?? (list.items.length && !ofType('ADVANCE').length ? 'CLIENT_EXPENSE' : 'ADVANCE');
  return (
    <PagedList<ContactExpense>
      list={{ ...list, items: ofType(type) }}
      onRefresh={() => Promise.all([summary.refetch(), list.query.refetch()])}
      header={
        <ListHeader>
          <Totals items={totals} loading={summary.isPending} />
          <AddFee kind="expenses" contact={contact} />
          <Segmented
            accessibilityLabel="Adiantamentos ou despesas"
            value={type}
            onChange={setType}
            items={[
              { value: 'ADVANCE', label: 'Adiantamentos' },
              { value: 'CLIENT_EXPENSE', label: 'Despesas' },
            ]}
          />
        </ListHeader>
      }
      renderItem={(item) => (
        <MoneyRow
          title={item.description}
          lines={[item.matterTitle]}
          meta={[date(item.date), item.billNumber && `Fatura nº ${item.billNumber}`]
            .filter(Boolean)
            .join(' · ')}
          value={money(item.value)}
          note={`Saldo ${money(item.clientBalance)}`}
          noteTone={Number(item.clientBalance) < 0 ? 'danger' : 'muted'}
          badge={statusOf('expenses', item.status)}
          onPress={() => router.push(feeHref('expenses', item.id))}
        />
      )}
      empty={
        <EmptyState
          compact
          illustration="money"
          title={type === 'ADVANCE' ? 'Nenhum adiantamento encontrado' : 'Nenhuma despesa encontrada'}
        />
      }
    />
  );
}

/** "Lançamentos do escritório" de um processo (honorários e despesas), dentro de uma tela que já rola. */
export function MatterFeesSection({
  matter,
  client,
}: {
  matter: RecordRef;
  /** Cliente principal do processo: o formulário abre com ele, como no web. */
  client?: RecordRef | null;
}) {
  const perms = usePerms();
  const [kind, setKind] = useState<FeeKind>('honoraries');
  const add = useAddMenu([kind === 'honoraries' ? 'HONORARY' : 'EXPENSE'], { matter, contact: client });
  if (!perms.can('honoraries.access')) return null;
  return (
    <Card
      flush
      title="Lançamentos do escritório"
      style={styles.section}
      action={
        add.available ? (
          <IconButton
            icon="plus"
            label={kind === 'honoraries' ? 'Adicionar honorário' : 'Adicionar despesa'}
            small
            {...add.button}
          />
        ) : undefined
      }
    >
      <Segmented
        accessibilityLabel="Tipo de lançamento financeiro"
        value={kind}
        onChange={setKind}
        style={styles.kinds}
        items={[
          { value: 'honoraries', label: 'Honorários' },
          { value: 'expenses', label: 'Despesas' },
        ]}
      />
      <MatterFees key={kind} matterId={matter.id} kind={kind} />
    </Card>
  );
}

function MatterFees({ matterId, kind }: { matterId: string; kind: FeeKind }) {
  const { items, query, loadMore } = useFees(kind, { matterId });
  useRefetchOnFocus(query);
  if (query.data === undefined)
    return query.error ? (
      <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
    ) : (
      <SkeletonRows rows={3} />
    );
  if (!items.length) return <EmptyState compact illustration="money" title="Nenhum lançamento encontrado" />;
  return (
    <View>
      {items.map((item, index) => {
        const last = index === items.length - 1 && !query.hasNextPage;
        return kind === 'honoraries' ? (
          <HonoraryRow key={item.id} item={item as Honorary} inRecord last={last} />
        ) : (
          <ExpenseRow key={item.id} item={item as Expense} inRecord last={last} />
        );
      })}
      {query.hasNextPage && (
        <Button
          title={query.isFetchNextPageError ? 'Tentar novamente' : 'Carregar mais'}
          variant="neutral"
          loading={query.isFetchingNextPage}
          onPress={query.isFetchNextPageError ? () => void query.fetchNextPage() : loadMore}
          style={styles.more}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  add: { alignSelf: 'flex-end' },
  // As linhas vão até a borda do cartão: o respiro de baixo fica com elas.
  section: { paddingBottom: 0 },
  kinds: { marginHorizontal: space.lg, marginBottom: space.xs },
  more: { alignSelf: 'center', marginVertical: space.sm },
});
