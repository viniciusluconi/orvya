import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatBRL } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card, DetailsCard } from '@/components/Card';
import { HeaderIcons } from '@/components/Header';
import type { MenuContent } from '@/components/Menu';
import { ScrollScreen } from '@/components/Screen';
import { Banner, QueryView } from '@/components/States';
import { Page } from '@/components/Surface';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { goBack } from '@/lib/navigation';
import { space } from '@/theme';
import { ChargeSection } from './ChargeSection';
import { hasActiveCharge, isOpenCharge } from './charges';
import { DetailSkeleton } from './DetailSkeleton';
import { EntryAttachments } from './EntryAttachments';
import {
  entryAbilities,
  entryDocument,
  entryStatus,
  entryTitle,
  kindLabels,
  settleLabel,
  useEntry,
  type EntryDetail,
} from './entries';
import { LinkValue } from './LinkValue';
import { useEntryActions } from './useEntryActions';

/** Lançamento: valor, situação, dados, cobrança do cliente e anexos, com a baixa no fim da tela. */
export function EntryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const perms = usePerms();
  const query = useEntry(id);
  useRefetchOnFocus(query);
  const actions = useEntryActions({ onRemoved: goBack });
  const entry = query.data;
  const can = entry && entryAbilities(entry, perms.readOnly);

  const moreOf = (current: EntryDetail): MenuContent => ({
    actions: [
      {
        label: 'Histórico',
        icon: 'history',
        onPress: () => {
          const params = new URLSearchParams({ registro: 'ENTRY', id, titulo: entryTitle(current) });
          router.push(`/historico?${params.toString()}` as Href);
        },
      },
      {
        label: 'Excluir',
        icon: 'trash-alt',
        destructive: true,
        hidden: !can?.remove,
        onPress: () => void actions.remove(current),
      },
    ],
  });

  return (
    <Page grouped>
      <Stack.Screen
        options={{
          title: !entry
            ? 'Lançamento'
            : entry.isTransfer
              ? 'Transferência'
              : entry.direction === 'IN'
                ? 'Entrada'
                : 'Saída',
          headerRight: () =>
            entry ? (
              <HeaderIcons
                items={[
                  {
                    icon: 'edit',
                    label: 'Editar',
                    hidden: !can?.edit,
                    disabled: actions.busy,
                    onPress: () => actions.edit(entry),
                  },
                  {
                    icon: 'ellipsis-h',
                    label: 'Mais ações',
                    disabled: actions.busy,
                    menu: moreOf(entry),
                  },
                ]}
              />
            ) : null,
        }}
      />
      <QueryView query={query} loading={<DetailSkeleton />}>
        {(data) => <Content entry={data} actions={actions} onRefresh={() => query.refetch()} />}
      </QueryView>
      {actions.sheet}
    </Page>
  );
}

function Content({
  entry,
  actions,
  onRefresh,
}: {
  entry: EntryDetail;
  actions: ReturnType<typeof useEntryActions>;
  onRefresh: () => Promise<unknown>;
}) {
  const perms = usePerms();
  const can = entryAbilities(entry, perms.readOnly);
  const incoming = entry.direction === 'IN';
  const status = entryStatus(entry);
  const charge = (
    <ChargeSection
      path={`/financial/entries/${entry.id}`}
      record={entry}
      value={entry.value}
      accountId={entry.accountId}
      canIssue={can.issueCharge}
      canCancel={can.cancelCharge}
      action={actions}
      onChanged={onRefresh}
    />
  );
  // Quem abre um lançamento já cobrado quase sempre quer copiar ou enviar: a cobrança vem antes dos dados. A que é emitida
  // aqui fica onde a pessoa tocou.
  const [chargeFirst] = useState(() => isOpenCharge(entry));
  return (
    <ScrollScreen
      onRefresh={onRefresh}
      footer={
        can.settle ? (
          <Button
            title={settleLabel(entry.direction)}
            icon="check"
            size="lg"
            style={styles.fill}
            disabled={actions.busy}
            onPress={() => actions.settle(entry)}
          />
        ) : can.unsettle ? (
          <Button
            title="Desfazer baixa"
            icon="undo"
            variant="neutral"
            size="lg"
            style={styles.fill}
            loading={actions.busy}
            onPress={() => void actions.unsettle(entry)}
          />
        ) : undefined
      }
    >
      <View style={styles.hero}>
        <Text variant="title" accessibilityRole="header" selectable>
          {entryTitle(entry)}
        </Text>
        <Text variant="section" tone={incoming ? 'primary' : 'danger'} selectable>
          {formatBRL(entry.value)}
        </Text>
        <View style={styles.status}>
          <Badge tone={status.tone}>{status.label}</Badge>
          <Text tone="muted">{`Vencimento ${date(entry.dueDate)}`}</Text>
        </View>
      </View>
      {entry.isTransfer && (
        <Banner tone="gray">
          Transferências são sempre realizadas. Para alterar a transferência, exclua-a e crie outra.
        </Banner>
      )}
      {entry.billId && (
        <Banner tone="gray">
          Lançamento gerado por uma fatura. A baixa segue as regras da fatura vinculada.
        </Banner>
      )}
      {!entry.settled && hasActiveCharge(entry) && (
        <Banner>
          Este lançamento tem uma cobrança em aberto. Ele será baixado quando o pagamento for confirmado.
        </Banner>
      )}
      {chargeFirst && charge}
      <DetailsCard
        items={[
          {
            label: incoming ? 'Recebida em' : 'Paga em',
            value: date(entry.settledAt),
            hidden: !entry.settledAt,
          },
          {
            label: incoming ? 'Recebida de' : 'Paga para',
            value: entry.counterpart && (
              <LinkValue href={`/contatos/${entry.counterpart.id}`}>{entry.counterpart.name}</LinkValue>
            ),
            hidden: entry.isTransfer,
          },
          { label: 'Conta', value: entry.account.name },
          {
            label: 'Tipo',
            value: entry.isTransfer ? 'Transferência' : kindLabels(entry.direction)[entry.kind],
          },
          { label: 'Categoria', value: entry.category.name, hidden: entry.isTransfer },
          { label: 'Centro de custo', value: entry.costCenter?.name, hidden: entry.isTransfer },
          { label: 'Número do documento', value: entryDocument(entry), hidden: !entryDocument(entry) },
          {
            label: 'Processo',
            value: entry.matter && (
              <LinkValue href={`/processos/${entry.matter.id}`}>{entry.matter.title}</LinkValue>
            ),
            hidden: !entry.matter,
          },
          {
            label: 'Fatura',
            value: !entry.bill ? null : perms.feature('financial') ? (
              <LinkValue href={`/financeiro/faturas/${entry.bill.id}`}>{`Nº ${entry.bill.number}`}</LinkValue>
            ) : (
              `Nº ${entry.bill.number}`
            ),
            hidden: !entry.bill,
          },
          { label: 'Recorrência', value: 'Mensal', hidden: !entry.recurrenceGroupId },
        ]}
      />
      {!chargeFirst && charge}
      <Card title="Anexos do lançamento">
        <EntryAttachments
          entryId={entry.id}
          files={entry.attachments}
          canEdit={!perms.readOnly}
          addVariant="small"
        />
      </Card>
    </ScrollScreen>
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
});
