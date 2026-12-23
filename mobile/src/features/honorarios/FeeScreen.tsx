import type { UseQueryResult } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Card, Details, type Detail } from '@/components/Card';
import { HeaderIcons } from '@/components/Header';
import type { IconName } from '@/components/Icon';
import { SkeletonCards } from '@/components/Loading';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { Banner, QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { useMembers } from '@/features/comum/lookups';
import { usePerms } from '@/lib/auth';
import { date, money } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { goBack } from '@/lib/navigation';
import { fonts, space } from '@/theme';
import { FeeAttachments } from './FeeAttachments';
import { feeHref, successLabel } from './FeeRow';
import { useFee, useRemoveFee } from './queries';
import { isOpen, percent, statusOf } from './rules';
import type { Expense, Fee, FeeKind, Honorary } from './types';

/** `/honorarios/[id]?tipo=honorario|despesa`: um honorário, uma despesa ou um adiantamento. */
export function FeeScreen() {
  const { id, tipo } = useLocalSearchParams<{ id: string; tipo?: string }>();
  return tipo === 'despesa' ? <ExpenseScreen id={id} /> : <HonoraryScreen id={id} />;
}

function HonoraryScreen({ id }: { id: string }) {
  const query = useFee('honoraries', id);
  const { nameOf } = useMembers();
  return (
    <FeeLayout<Honorary> kind="honoraries" query={query} title="Honorário">
      {(fee) => ({
        value: fee.value ? money(fee.value) : (successLabel(fee) ?? '—'),
        details: [
          { label: 'Vencimento', value: date(fee.dueDate), hidden: !fee.dueDate },
          {
            label: 'Valor recebido',
            value: <Text tone="success">{money(fee.receivedValue)}</Text>,
            hidden: !fee.receivedValue,
          },
          {
            label: '% de honorário',
            value: `${percent(fee.successPct ?? 0)}%`,
            hidden: fee.kind !== 'SUCCESS_PERCENTAGE',
          },
          {
            label: 'Alertar ao encerrar o processo',
            value: fee.alertOnClose ? 'Sim' : 'Não',
            hidden: fee.kind !== 'SUCCESS_PERCENTAGE',
          },
          { label: 'Responsável', value: nameOf(fee.responsibleId) },
        ],
      })}
    </FeeLayout>
  );
}

function ExpenseScreen({ id }: { id: string }) {
  const query = useFee('expenses', id);
  const { readOnly } = usePerms();
  const { nameOf } = useMembers();
  return (
    <FeeLayout<Expense>
      kind="expenses"
      query={query}
      title={query.data?.kind === 'ADVANCE' ? 'Adiantamento' : 'Despesa'}
    >
      {(fee) => ({
        value: money(fee.value),
        details: [
          { label: 'Data', value: date(fee.date) },
          { label: 'Responsável', value: nameOf(fee.responsibleId) },
        ],
        footer: <FeeAttachments expense={fee} canChange={!readOnly && isOpen(fee)} />,
      })}
    </FeeLayout>
  );
}

function FeeLayout<T extends Fee>({
  kind,
  query,
  title,
  children,
}: {
  kind: FeeKind;
  query: UseQueryResult<T>;
  title: string;
  children: (fee: T) => { value: string; details: Detail[]; footer?: ReactNode };
}) {
  const perms = usePerms();
  const remove = useRemoveFee();
  const [removing, setRemoving] = useState(false);
  useRefetchOnFocus(query);
  const fee = query.data;
  const editable = !!fee && !perms.readOnly && isOpen(fee);

  const exclude = async (item: T) => {
    setRemoving(true);
    if (await remove(kind, item)) goBack();
    else setRemoving(false);
  };

  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerRight: () =>
            editable && (
              <HeaderIcons
                items={[
                  {
                    icon: 'edit',
                    label: 'Editar',
                    disabled: removing,
                    onPress: () => router.push(feeHref(kind, fee.id, '/editar')),
                  },
                  {
                    icon: 'trash-alt',
                    label: 'Excluir',
                    disabled: removing,
                    onPress: () => void exclude(fee),
                  },
                ]}
              />
            ),
        }}
      />
      <QueryView
        query={query}
        loading={
          <View style={styles.loading}>
            <SkeletonCards />
          </View>
        }
      >
        {(item) => {
          const { value, details, footer } = children(item);
          const status = statusOf(kind, item.status);
          const canOpenBill = perms.can('financial.access') && perms.feature('financial');
          return (
            <ScrollScreen onRefresh={query.refetch}>
              <View style={styles.hero}>
                <View style={styles.amount}>
                  <Text variant="title" style={styles.value}>
                    {value}
                  </Text>
                  <Badge tone={status.tone}>{status.label}</Badge>
                </View>
                <Text variant="input" selectable>
                  {item.description}
                </Text>
              </View>
              {!isOpen(item) && (
                <Banner
                  action={
                    item.billId && canOpenBill
                      ? {
                          label: 'Ver fatura',
                          onPress: () => router.push(`/financeiro/faturas/${item.billId}` as Href),
                        }
                      : undefined
                  }
                >
                  Já faturado. Para alterar, cancele a fatura antes.
                </Banner>
              )}
              <Card compact>
                <Details inline items={details} />
              </Card>
              <Records fee={item} />
              {footer}
            </ScrollScreen>
          );
        }}
      </QueryView>
    </>
  );
}

/** Processo, atendimento e cliente do item, cada um abrindo a própria tela. */
function Records({ fee }: { fee: Fee }) {
  const records: { icon: IconName; label: string; kind: string; href: string }[] = [];
  if (fee.matter)
    records.push({
      icon: 'folder',
      label: fee.matter.title,
      kind: 'Processo',
      href: `/processos/${fee.matter.id}`,
    });
  if (fee.consultation)
    records.push({
      icon: 'user-sound',
      label: fee.consultation.subject,
      kind: 'Atendimento',
      href: `/atendimentos/${fee.consultation.id}`,
    });
  if (fee.client)
    records.push({
      icon: 'user',
      label: fee.client.name,
      kind: 'Cliente',
      href: `/contatos/${fee.client.id}`,
    });
  if (!records.length) return null;
  return (
    <MenuGroup>
      {records.map(({ icon, label, kind, href }, index) => (
        <MenuRow
          key={href}
          icon={icon}
          label={label}
          description={kind}
          last={index === records.length - 1}
          onPress={() => router.push(href as Href)}
        />
      ))}
    </MenuGroup>
  );
}

const styles = StyleSheet.create({
  loading: { padding: space.lg },
  hero: { gap: space.xs },
  amount: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md },
  value: { fontFamily: fonts.semibold },
});
