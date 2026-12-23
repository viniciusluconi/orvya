import { router } from 'expo-router';
import { MoneyRow, type RowAction } from '@/features/honorarios/MoneyRow';
import { date, money } from '@/lib/format';
import { colors } from '@/theme';
import { useChargeHref } from './queries';
import { billingTypeOf, shareText, statusOf } from './rules';
import type { Charge } from './types';
import { useSecondCopy } from './useSecondCopy';

/** O que é a cobrança e quando vence, igual para todas as contas. */
function linesOf(charge: Charge) {
  const { carnet } = charge;
  return {
    what: charge.description ?? billingTypeOf(charge.billingType),
    when: carnet
      ? [
          `Carnê · ${carnet.paid} de ${carnet.parcels} pagas`,
          carnet.nextDueDate && `próxima em ${date(carnet.nextDueDate)}`,
        ]
      : [charge.paymentDate ? `Paga em ${date(charge.paymentDate)}` : `Vence em ${date(charge.dueDate)}`],
  };
}

/** Linha de uma cobrança ou de um carnê. */
export function ChargeRow({
  accountId,
  charge,
  onCancel,
}: {
  accountId: string;
  charge: Charge;
  /** Sem ela, a pessoa só consulta. */
  onCancel?: (charge: Charge) => void;
}) {
  const hrefOf = useChargeHref(accountId);
  const { share } = useSecondCopy(accountId);
  const { what, when } = linesOf(charge);
  const link = charge.invoiceUrl ?? charge.bankSlipUrl;
  const actions: RowAction[] = [];
  // Só o que ainda pode ser pago é mandado ao cliente e cancelado.
  if (charge.removable && link)
    actions.push({
      icon: 'share-alt',
      label: 'Compartilhar',
      color: colors.primary,
      onPress: () => void share(shareText(charge, link)),
    });
  if (charge.removable && onCancel)
    actions.push({
      icon: 'times-circle',
      label: 'Cancelar',
      color: colors.danger,
      destructive: true,
      onPress: () => onCancel(charge),
    });
  return (
    <MoneyRow
      title={charge.customerName}
      lines={[what]}
      meta={when.filter(Boolean).join(' · ')}
      value={money(charge.value)}
      badge={statusOf(charge)}
      actions={actions}
      onPress={() => router.push(hrefOf(charge))}
    />
  );
}

/** Cobrança na lista de um contato: o nome dele já está na tela, e o que muda é o que foi cobrado e em qual conta. */
export function ContactChargeRow({
  charge,
  accountName,
}: {
  charge: Charge & { accountId: string };
  /** Só quando há mais de uma conta. */
  accountName?: string;
}) {
  const hrefOf = useChargeHref(charge.accountId);
  const { what, when } = linesOf(charge);
  const type = charge.kind === 'CARNET' ? null : billingTypeOf(charge.billingType);
  return (
    <MoneyRow
      title={what}
      lines={[[type !== what && type, accountName].filter(Boolean).join(' · ')]}
      meta={when.filter(Boolean).join(' · ')}
      value={money(charge.value)}
      badge={statusOf(charge)}
      onPress={() => router.push(hrefOf(charge))}
    />
  );
}
