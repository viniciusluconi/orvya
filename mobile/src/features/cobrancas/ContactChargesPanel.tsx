import { router } from 'expo-router';
import { FlatList, RefreshControl } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Loading } from '@/components/Loading';
import { ListHeader } from '@/components/Screen';
import { Banner, EmptyState, QueryView } from '@/components/States';
import { useRefetchOnFocus, useRefresh } from '@/lib/lists';
import { colors, size, space } from '@/theme';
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
  const insets = useSafeAreaInsets();
  const refresh = useRefresh(onRefresh);
  const failed = accounts.filter((account) => account.error);
  return (
    <FlatList
      data={items}
      keyExtractor={(charge) => `${charge.accountId}:${charge.id}`}
      renderItem={({ item }) => (
        <ContactChargeRow charge={item} accountName={accounts.length > 1 ? item.accountName : undefined} />
      )}
      refreshControl={<RefreshControl {...refresh} tintColor={colors.muted} />}
      contentContainerStyle={{
        flexGrow: 1,
        width: '100%',
        maxWidth: size.content,
        alignSelf: 'center',
        paddingBottom: insets.bottom + space.xxl,
      }}
      ListHeaderComponent={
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
      ListEmptyComponent={
        accounts.length ? (
          <EmptyState compact illustration="charges" title="Nenhuma cobrança vinculada" />
        ) : (
          <NoChargeAccount />
        )
      }
    />
  );
}
