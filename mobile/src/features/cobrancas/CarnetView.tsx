import { router } from 'expo-router';
import { View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card, Details } from '@/components/Card';
import { MenuGroup, Row } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { openForm } from '@/features/comum/context';
import { usePerms } from '@/lib/auth';
import { date, money } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { space } from '@/theme';
import { ActionGroup, Hero, HistoryCard, PayerCard } from './ChargeParts';
import { Waiting } from './ChargeStates';
import { useCarnet, useChargeHref } from './queries';
import { carnetStatus, eventTime, isPayable, shareText, statusOf } from './rules';
import type { CarnetDetail, Parcel } from './types';
import { useChargeActions } from './useChargeActions';
import { useSecondCopy } from './useSecondCopy';

/** Carnê: situação, segunda via, parcelas e o que ainda pode ser feito com ele. */
export function CarnetView({ accountId, id }: { accountId: string; id: string }) {
  const query = useCarnet(accountId, id);
  useRefetchOnFocus(query);
  return (
    <QueryView query={query} loading={<Waiting />}>
      {(carnet) => <CarnetContent accountId={accountId} carnet={carnet} onRefresh={query.refetch} />}
    </QueryView>
  );
}

function CarnetContent({
  accountId,
  carnet,
  onRefresh,
}: {
  accountId: string;
  carnet: CarnetDetail;
  onRefresh: () => Promise<unknown>;
}) {
  const { readOnly } = usePerms();
  const actions = useChargeActions(accountId, true);
  const copy = useSecondCopy(accountId);
  const { customer, links, parcels } = carnet;
  const link = links?.view ?? links?.pdf ?? null;
  // Sem parcela em aberto não há o que cobrar, reenviar nem cancelar.
  const open = parcels.some(isPayable);
  const description = carnet.items?.[0]?.name ?? null;
  const count = `${carnet.paid} de ${carnet.parcelsCount} parcelas pagas`;

  return (
    <>
      <ScrollScreen onRefresh={onRefresh}>
        <Hero
          value={carnet.value}
          status={carnetStatus(carnet.status)}
          name={customer?.name ?? parcels[0]?.customerName ?? 'Cliente não identificado'}
          lines={[
            carnet.nextDueDate ? `${count} · próxima em ${date(carnet.nextDueDate)}` : count,
            description,
          ]}
        />
        {open && !!link && (
          <Button
            title="Compartilhar carnê"
            icon="share-alt"
            size="lg"
            haptic
            onPress={() =>
              void copy.share(shareText({ kind: 'CARNET', value: carnet.value, dueDate: null }, link))
            }
          />
        )}
        <ActionGroup
          title="Segunda via"
          actions={[
            {
              icon: 'file-pdf',
              label: 'Abrir boletos em aberto',
              hidden: !parcels.some((parcel) => isPayable(parcel) && parcel.printable),
              loading: copy.opening,
              onPress: () => void copy.openSlip(`carnet:${carnet.id}`),
            },
            {
              icon: 'link',
              label: 'Copiar link do carnê',
              hidden: !open || !link,
              onPress: () => void copy.copy(link ?? '', 'Link copiado.'),
            },
            {
              icon: 'external-link',
              label: 'Abrir página do carnê',
              hidden: carnet.status === 'CANCELED' || !links?.view,
              onPress: () => copy.openPage(links?.view ?? ''),
            },
            {
              icon: 'envelope',
              label: 'Enviar por e-mail',
              hidden: !open || readOnly,
              onPress: () => actions.sendCarnetEmail(carnet.id, customer?.email ?? null),
            },
          ]}
        />
        <Parcels accountId={accountId} parcels={parcels} />
        <ActionGroup
          title="Ações"
          busy={actions.busy}
          actions={[
            {
              icon: 'clone',
              label: 'Replicar carnê',
              hidden: readOnly,
              onPress: () =>
                openForm(
                  '/cobrancas/nova',
                  {},
                  {
                    conta: accountId,
                    forma: 'CARNET',
                    valor: carnet.value,
                    parcelas: String(carnet.parcelsCount),
                    descricao: description,
                  },
                ),
            },
            {
              icon: 'edit',
              label: 'Adicionar anotação',
              hidden: readOnly,
              onPress: () => actions.addCarnetNote(carnet.id),
            },
            {
              icon: 'times-circle',
              label: 'Cancelar carnê',
              danger: true,
              hidden: readOnly || !open,
              onPress: () => void actions.cancelCarnet(carnet.id),
            },
          ]}
        />
        {customer && <PayerCard payer={customer} contactId={null} />}
        <Card title="Dados do carnê" compact>
          <Details
            inline
            items={[
              { label: 'Parcelas', value: String(carnet.parcelsCount) },
              { label: 'Emissão', value: eventTime(carnet.createdAt) },
              { label: 'Número', value: carnet.id, hidden: !/^\d+$/.test(carnet.id) },
            ]}
          />
        </Card>
        <HistoryCard history={carnet.history} />
      </ScrollScreen>
      {actions.sheet}
    </>
  );
}

function Parcels({ accountId, parcels }: { accountId: string; parcels: Parcel[] }) {
  const hrefOf = useChargeHref(accountId);
  return (
    <MenuGroup title="Parcelas">
      {parcels.map((parcel, index) => {
        const status = statusOf(parcel);
        const title = `Parcela ${parcel.installmentNumber ?? index + 1}`;
        const due = parcel.paymentDate
          ? `Paga em ${date(parcel.paymentDate)}`
          : `Vence em ${date(parcel.dueDate)}`;
        return (
          <Row
            key={parcel.id}
            last={index === parcels.length - 1}
            accessibilityLabel={`${title}, ${money(parcel.value)}, ${status.label}, ${due}`}
            onPress={() => router.push(hrefOf(parcel))}
            trailing={
              <View style={{ alignItems: 'flex-end', gap: space.xs + 2 }}>
                <Text variant="medium">{money(parcel.value)}</Text>
                <Badge tone={status.tone} style={{ alignSelf: 'flex-end' }}>
                  {status.label}
                </Badge>
              </View>
            }
          >
            <Text variant="medium">{title}</Text>
            <Text variant="small" tone="muted">
              {due}
            </Text>
          </Row>
        );
      })}
    </MenuGroup>
  );
}
