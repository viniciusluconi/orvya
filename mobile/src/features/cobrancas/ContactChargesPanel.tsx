import { router } from 'expo-router';
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { Loading } from '@/components/Loading';
import { GroupedList, ListHeader } from '@/components/Screen';
import { Banner, EmptyState, QueryView } from '@/components/States';
import { useRefetchOnFocus } from '@/lib/lists';
import { ContactChargeRow } from './ChargeRow';
import { NoChargeAccount } from './ChargeStates';
import { useContactCharges } from './queries';
import type { ContactCharges } from './types';

/** Cobranças de um contato, com segunda via. Ocupa a área que recebe e rola sozinho. Só para quem tem o financeiro. */
export function ContactChargesPanel({ contactId }: { contactId: string }) {
  const query = useContactCharges(contactId);
  useRefetchOnFocus(query);
  return (
    // A consulta passa por todas as contas, uma de cada vez, e pode demorar: o texto diz o que está acontecendo.
    <QueryView query={query} loading={<Loading label="Consultando as cobranças…" />}>
      {(data) => <ContactChargesList data={data} onRefresh={query.refetch} />}
    </QueryView>
  );
}

function ContactChargesList({
  data: { items, accounts },
  onRefresh,
}: {
  data: ContactCharges;
  onRefresh: () => Promise<unknown>;
}) {
  const failed = accounts.filter((account) => account.error);
  // O número de uma cobrança só não se repete dentro da mesma conta.
  const rows = items.map((charge) => ({ id: `${charge.accountId}:${charge.id}`, charge }));
  return (
    <GroupedList
      sections={rows.length ? [{ key: 'cobrancas', title: 'Cobranças', data: rows }] : []}
      onRefresh={onRefresh}
      renderHeader={() => <View />}
      renderItem={({ charge }) => (
        <ContactChargeRow
          charge={charge}
          accountName={accounts.length > 1 ? charge.accountName : undefined}
        />
      )}
      header={
        accounts.length ? (
          <ListHeader>
            {failed.length > 0 && (
              <Banner
                tone="warning"
                title={
                  failed.length === 1
                    ? `A conta ${failed[0].name} não respondeu`
                    : 'Algumas contas não responderam'
                }
              >
                {failed.length === 1
                  ? 'As cobranças dela não estão na lista. Puxe para tentar de novo.'
                  : `As cobranças de ${failed.map((account) => account.name).join(', ')} não estão na lista. Puxe para tentar de novo.`}
              </Banner>
            )}
            <Button
              title="Abrir Cobranças"
              variant="neutral"
              style={{ alignSelf: 'flex-end' }}
              onPress={() => router.push('/cobrancas')}
            />
          </ListHeader>
        ) : undefined
      }
      empty={
        accounts.length ? (
          <EmptyState compact illustration="charges" title="Nenhuma cobrança vinculada" />
        ) : (
          <NoChargeAccount />
        )
      }
    />
  );
}
