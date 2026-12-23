import { tenantChargeSchema } from '@orvya/shared';
import { percent } from '@/features/honorarios/rules';
import { money, plural } from '@/lib/format';
import type { ChargeAccountInfo } from './types';

/** Multa ou desconto: percentual ou valor em reais. */
export interface Adjust {
  type: string;
  value: string | null;
}

export interface Adjustments {
  interest: string | null;
  fine: Adjust;
  discount: Adjust & { days: number };
}

export interface ChargeValues {
  accountId: string;
  client: { id: string; label: string } | null;
  billingType: string | null;
  value: string | null;
  installments: number;
  dueDate: string | null;
  description: string;
  /** `null` enquanto a pessoa não muda nada: valem os padrões da conta. */
  adjustments: Adjustments | null;
}

const text = (value: number | null | undefined) => (value ? value.toFixed(2) : null);

/** Juros, multa e desconto que a conta usa quando ninguém diz outra coisa. */
export function defaultAdjustments(settings: ChargeAccountInfo['settings'] | undefined): Adjustments {
  const discount = settings?.discount;
  return {
    interest: text(settings?.interestPct),
    fine: { type: 'PERCENTAGE', value: text(settings?.finePct) },
    discount: {
      type: discount?.type ?? 'PERCENTAGE',
      value: text(discount?.value),
      days: discount?.dueDateLimitDays ?? 0,
    },
  };
}

const amountOf = ({ type, value }: Adjust) => (type === 'FIXED' ? money(value) : `${percent(value ?? 0)}%`);

/** Uma linha com o que vale para a cobrança, para a seção fechada. O carnê não aceita desconto. */
export function adjustmentsSummary({ interest, fine, discount }: Adjustments, carnet: boolean): string {
  return [
    Number(interest) ? `juros de ${percent(interest ?? 0)}% ao mês` : 'sem juros',
    Number(fine.value) ? `multa de ${amountOf(fine)}` : 'sem multa',
    !carnet && Number(discount.value) ? `desconto de ${amountOf(discount)}` : 'sem desconto',
  ].join(', ');
}

/** Parcelas só nas formas de pagamento que a conta divide. */
export const acceptsInstallments = (info: ChargeAccountInfo | undefined, billingType: string | null) =>
  !!billingType &&
  !!info?.capabilities?.installments &&
  (!info.capabilities.installmentBillingTypes ||
    info.capabilities.installmentBillingTypes.includes(billingType));

const MAX_INSTALLMENTS = 12;
const MIN_INSTALLMENT = 5;

export function installmentOptions(value: string | null, carnet: boolean) {
  const total = Number(value ?? 0);
  return Array.from({ length: MAX_INSTALLMENTS }, (_, index) => {
    const count = index + 1;
    const each = total / count;
    return {
      value: String(count),
      label: count === 1 && !carnet ? `À vista (${money(total)})` : `${count}x de ${money(each)}`,
      disabled: count > 1 && each < MIN_INSTALLMENT,
    };
  });
}

/** Prazos do desconto oferecidos pelo web. */
export const DISCOUNT_DAYS = [0, 1, 2, 3, 5, 7, 10, 15, 20, 30].map((days) => ({
  value: String(days),
  label: days ? `Até ${plural(days, 'dia', 'dias')} antes do vencimento` : 'Até o dia do vencimento',
}));

export function chargeBody(values: ChargeValues, info: ChargeAccountInfo | undefined) {
  const { interest, fine, discount } = values.adjustments ?? defaultAdjustments(info?.settings);
  const carnet = values.billingType === 'CARNET';
  return {
    accountId: values.accountId,
    contactId: values.client?.id ?? '',
    billingType: values.billingType,
    value: values.value ?? '',
    dueDate: values.dueDate ?? undefined,
    installmentCount: values.installments,
    interestPct: Number(interest ?? 0),
    fine: { type: fine.type, value: Number(fine.value ?? 0) },
    discount: {
      type: discount.type,
      value: carnet ? 0 : Number(discount.value ?? 0),
      dueDateLimitDays: carnet ? 0 : discount.days,
    },
    description: values.description.trim() || null,
    // Envio pelos Correios só existe no web.
    postalService: false,
  };
}

/** Campos com o nome que têm no servidor, na ordem da tela. */
const FIELDS: [path: string, label: string][] = [
  ['accountId', 'Conta'],
  ['contactId', 'Cliente'],
  ['value', 'Valor'],
  ['billingType', 'Forma de pagamento'],
  ['installmentCount', 'Parcelas'],
  ['dueDate', 'Vencimento'],
  ['description', 'Descrição'],
  ['interestPct', 'Juros ao mês'],
  ['fine', 'Valor da multa'],
  ['fine.value', 'Valor da multa'],
  ['discount', 'Valor do desconto'],
  ['discount.value', 'Valor do desconto'],
];

/** Erros na seção "Juros, multa e desconto", que se abre para mostrá-los. */
export const hasAdjustmentError = (errors: Record<string, string>) =>
  Object.keys(errors).some((path) => /^(?:interestPct|fine|discount)(?:\.|$)/.test(path));

export const chargeProblemLabels = (errors: Record<string, string>) => [
  ...new Set(FIELDS.filter(([path]) => path in errors).map(([, label]) => label)),
];

export function chargeProblems(values: ChargeValues, info: ChargeAccountInfo | undefined) {
  const problems: Record<string, string> = {};
  const checked = tenantChargeSchema.safeParse(chargeBody(values, info));
  for (const { path, message } of checked.error?.issues ?? []) problems[path.join('.')] ??= message;
  if (values.value === null) problems.value = 'Obrigatório';
  return problems;
}
