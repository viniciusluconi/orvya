import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { Button } from '@/components/Button';
import { Card, Details } from '@/components/Card';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { ErrorState, QueryView } from '@/components/States';
import { usePerms } from '@/lib/auth';
import { date, money } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { goBack } from '@/lib/navigation';
import { CarnetView } from './CarnetView';
import { ActionGroup, adjustmentDetails, Hero, HistoryCard, ItemsCard, PayerCard } from './ChargeParts';
import { NoChargeAccount, RestrictedCharges, Waiting } from './ChargeStates';
import { useCharge, useChargeAccountInfo, useChargeAccounts, useChargeSource } from './queries';
import { billingTypeOf, hasPanel, isPayable, originOf, shareText, statusOf } from './rules';
import type { ChargeDetail } from './types';
import { useChargeActions } from './useChargeActions';
import { useSecondCopy } from './useSecondCopy';

/** `/cobrancas/[id]?conta=<conta>&tipo=carne`: uma cobrança, uma parcela ou um carnê. */
export function ChargeScreen() {
  const { id, conta, tipo } = useLocalSearchParams<{ id: string; conta?: string; tipo?: string }>();
  const perms = usePerms();
  const { query, main } = useChargeAccounts();
  const carnet = tipo === 'carne';
  // Sem a conta no endereço (um atalho antigo), vale a padrão.
  const accountId = conta || main?.id;
  return (
    <>
      <Stack.Screen options={{ title: carnet ? 'Carnê' : 'Cobrança' }} />
      {!perms.can('financial.access') ? (
        <RestrictedCharges />
      ) : accountId ? (
        carnet ? (
          <CarnetView accountId={accountId} id={id} />
        ) : (
          <ChargeView accountId={accountId} id={id} />
        )
      ) : query.isPending ? (
        <Waiting />
      ) : query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <NoChargeAccount />
      )}
    </>
  );
}

function ChargeView({ accountId, id }: { accountId: string; id: string }) {
  const query = useCharge(accountId, id);
  useRefetchOnFocus(query);
  return (
    <QueryView query={query} loading={<Waiting />}>
      {(detail) => <ChargeContent accountId={accountId} detail={detail} onRefresh={query.refetch} />}
    </QueryView>
  );
}

function ChargeContent({
  accountId,
  detail: { charge, customer, history, items, links, carnet },
  onRefresh,
}: {
  accountId: string;
  detail: ChargeDetail;
  onRefresh: () => Promise<unknown>;
}) {
  const perms = usePerms();
  const info = useChargeAccountInfo(accountId).data;
  const panel = !!info && hasPanel(info);
  const actions = useChargeActions(accountId, panel);
  const copy = useSecondCopy(accountId);
  const source = useChargeSource(accountId, charge).data;

  const payable = isPayable(charge);
  const canChange = !perms.readOnly && payable;
  const link = links?.view ?? links?.pdf ?? null;
  // Estornada, contestada ou cancelada: o link não serve mais ao cliente.
  const alive = !!charge.group;
  const name = carnet ? 'parcela' : 'cobrança';

  return (
    <>
      <Stack.Screen options={{ title: carnet ? 'Parcela de carnê' : 'Cobrança' }} />
      <ScrollScreen onRefresh={onRefresh}>
        <Hero
          value={charge.value}
          status={statusOf(charge)}
          name={charge.customerName}
          lines={[
            charge.paymentDate ? `Paga em ${date(charge.paymentDate)}` : `Vence em ${date(charge.dueDate)}`,
            charge.description,
          ]}
        />
        {payable && !!link && (
          <Button
            title={`Compartilhar ${name}`}
            icon="share-alt"
            size="lg"
            haptic
            onPress={() => void copy.share(shareText(charge, link))}
          />
        )}
        <ActionGroup
          title="Segunda via"
          actions={[
            {
              icon: 'qrcode',
              label: 'Copiar código PIX',
              hidden: !payable || !source?.pix,
              onPress: () => void copy.copy(source?.pix ?? '', 'Código PIX copiado.'),
            },
            {
              icon: 'copy',
              label: 'Copiar linha digitável',
              hidden: !payable || !source?.line,
              onPress: () => void copy.copy(source?.line ?? '', 'Linha digitável copiada.'),
            },
            {
              icon: 'file-pdf',
              label: 'Abrir boleto',
              hidden: !charge.printable || !alive,
              loading: copy.opening,
              onPress: () => void copy.openSlip(charge.id),
            },
            {
              icon: 'link',
              label: 'Copiar link de pagamento',
              hidden: !payable || !link,
              onPress: () => void copy.copy(link ?? '', 'Link copiado.'),
            },
            {
              icon: 'external-link',
              label: 'Abrir página de pagamento',
              hidden: !alive || !links?.view,
              onPress: () => copy.openPage(links?.view ?? ''),
            },
            {
              icon: 'envelope',
              label: 'Enviar por e-mail',
              hidden: !panel || !canChange || charge.billingType === 'CREDIT_CARD',
              onPress: () => actions.sendEmail(charge, customer?.email ?? charge.customerEmail),
            },
          ]}
        />
        <ActionGroup
          title="Ações"
          busy={actions.busy}
          actions={[
            {
              icon: 'calendar-alt',
              label: 'Alterar vencimento',
              // Cada tipo de conta altera por um caminho: só depois de saber qual é.
              hidden: !canChange || !info || (!panel && !charge.editable),
              onPress: () => actions.changeDueDate(charge),
            },
            {
              icon: 'check-circle',
              label: 'Marcar como paga',
              hidden: !panel || !canChange,
              onPress: () => void actions.settle(charge),
            },
            {
              icon: 'edit',
              label: 'Adicionar anotação',
              hidden: !panel || perms.readOnly,
              onPress: () => actions.addNote(charge),
            },
            {
              icon: 'times-circle',
              label: `Cancelar ${name}`,
              danger: true,
              hidden: !canChange || !charge.removable,
              onPress: () => void actions.cancel(charge, name).then((canceled) => canceled && goBack()),
            },
          ]}
        />
        <Card title="Dados da cobrança" compact>
          <Details
            inline
            items={[
              { label: 'Forma de pagamento', value: billingTypeOf(charge.billingType) },
              {
                label: 'Parcela',
                value: `${carnet?.parcel ?? charge.installmentNumber}${carnet?.parcels ? ` de ${carnet.parcels}` : ''}`,
                hidden: !carnet?.parcel && !charge.installmentNumber,
              },
              { label: 'Vencimento', value: date(charge.dueDate) },
              { label: 'Pagamento', value: date(charge.paymentDate), hidden: !charge.paymentDate },
              { label: 'Emissão', value: date(charge.dateCreated) },
              {
                label: 'Valor líquido',
                value: money(charge.netValue),
                hidden: !charge.netValue || Number(charge.netValue) === Number(charge.value),
              },
              ...adjustmentDetails(charge),
              { label: 'Origem', value: originOf(charge) ?? 'Emitida pelo Orvya' },
              // Contas com número de cobrança: é o que o cliente vê no boleto.
              { label: 'Número', value: charge.id, hidden: !/^\d+$/.test(charge.id) },
            ]}
          />
        </Card>
        {source && <SourceRow entryId={source.entryId} billId={source.billId} />}
        <PayerCard
          payer={
            customer ?? {
              name: charge.customerName,
              email: charge.customerEmail,
              document: null,
              phone: null,
              address: null,
            }
          }
          contactId={charge.contactId}
        />
        <ItemsCard items={items} />
        <HistoryCard history={history} />
      </ScrollScreen>
      {actions.sheet}
    </>
  );
}

/** Lançamento ou fatura que gerou a cobrança. */
function SourceRow({ entryId, billId }: { entryId: string; billId: string | null }) {
  const perms = usePerms();
  const bill = perms.feature('financial') ? billId : null;
  return (
    <MenuGroup>
      <MenuRow
        icon="receipt"
        label={bill ? 'Abrir a fatura' : 'Abrir o lançamento'}
        last
        onPress={() =>
          router.push((bill ? `/financeiro/faturas/${bill}` : `/financeiro/lancamentos/${entryId}`) as Href)
        }
      />
    </MenuGroup>
  );
}
