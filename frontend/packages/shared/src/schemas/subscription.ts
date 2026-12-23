import { z } from 'zod';
import { couponCode } from './coupons';
import { cleanCpfCnpj, isValidCpfCnpj } from '../validators';
import { email, isoDate, money } from './common';

// Schemas Zod de Plano de uso / assinatura do escritório e cobrança Asaas (doc 06 Parte A).

/**
 * Formas de pagamento do plano: a forma é escolhida na contratação (ou trocada depois) e vale para todas as faturas.
 * Cartão é pago na página segura do provedor; no Asaas a recorrência segue `UNDEFINED` (ver `hostedBillingType`).
 */
export const BILLING_TYPES = ['PIX', 'BOLETO', 'CREDIT_CARD'] as const;
export type BillingType = (typeof BILLING_TYPES)[number];
export const DEFAULT_BILLING_TYPE: BillingType = 'PIX';
export const BILLING_TYPE_LABEL: Record<BillingType, string> = {
  PIX: 'PIX',
  BOLETO: 'Boleto',
  CREDIT_CARD: 'Cartão de crédito',
};
export const isBillingType = (v: unknown): v is BillingType =>
  (BILLING_TYPES as readonly unknown[]).includes(v);
/** Preferência gravada da assinatura; valores legados (`UNDEFINED`) caem no padrão. */
export const planBillingType = (v: string | null | undefined): BillingType =>
  isBillingType(v) ? v : DEFAULT_BILLING_TYPE;
/**
 * Rótulo da forma de uma fatura do plano. `UNDEFINED` é a forma remota da fatura paga na página segura do provedor
 * (cartão) ou de faturas legadas; exibe a preferência da assinatura quando conhecida.
 */
export const invoiceBillingTypeLabel = (
  invoiceType: string | null | undefined,
  preferred?: string | null,
) => {
  if (!invoiceType) return '—';
  if (isBillingType(invoiceType)) return BILLING_TYPE_LABEL[invoiceType];
  if (invoiceType === 'UNDEFINED')
    return isBillingType(preferred) ? BILLING_TYPE_LABEL[preferred] : 'Página de pagamento';
  return invoiceType;
};

export const SUBSCRIPTION_STATUS_LABEL: Record<string, string> = {
  TRIAL: 'Teste grátis',
  PENDING_PAYMENT: 'Aguardando pagamento',
  ACTIVE: 'Ativa',
  PAST_DUE: 'Inadimplente',
  SUSPENDED: 'Suspensa',
  CANCELED: 'Cancelada',
};

export const INVOICE_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Em aberto',
  AWAITING_RISK_ANALYSIS: 'Em análise',
  CONFIRMED: 'Confirmada',
  RECEIVED: 'Recebida',
  RECEIVED_IN_CASH: 'Recebida em dinheiro',
  OVERDUE: 'Vencida',
  REFUND_REQUESTED: 'Estorno solicitado',
  REFUND_IN_PROGRESS: 'Estorno em andamento',
  REFUNDED: 'Estornada',
  CHARGEBACK_REQUESTED: 'Chargeback',
  CHARGEBACK_DISPUTE: 'Disputa de chargeback',
  AWAITING_CHARGEBACK_REVERSAL: 'Aguardando reversão',
  CANCELED: 'Cancelada',
};
export const INVOICE_PAID = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'] as const;
export const INVOICE_OPEN = ['PENDING', 'AWAITING_RISK_ANALYSIS', 'OVERDUE'] as const;
export const INVOICE_KIND_LABEL: Record<string, string> = {
  SUBSCRIPTION: 'Assinatura',
  PRORATION: 'Pro-rata',
  MANUAL: 'Avulsa',
};

export const ADDON_TYPES = ['EXTRA_USER'] as const;
export const ADDON_LABEL: Record<string, string> = {
  EXTRA_USER: 'Usuário adicional',
};

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const billingCustomerSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome ou razão social.').max(120),
  cpfCnpj: z
    .string({ error: 'Informe o CPF/CNPJ.' })
    .refine((v) => isValidCpfCnpj(v), 'CPF/CNPJ inválido.')
    .transform((v) => cleanCpfCnpj(v)),
  email,
  phone: optText(20),
  postalCode: optText(9),
  address: optText(200),
  addressNumber: optText(20),
  complement: optText(100),
  province: optText(100),
  city: optText(100),
  state: optText(2),
});

export const checkoutSchema = z.object({
  quoteToken: z.string().length(64).optional(),
  planCode: z.string().min(1, 'Selecione um plano.'),
  cycle: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
  billingType: z
    .enum(BILLING_TYPES, { error: 'Selecione PIX, boleto ou cartão de crédito.' })
    .default(DEFAULT_BILLING_TYPE),
  customer: billingCustomerSchema,
  couponCode: couponCode
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null))
    .transform((v) => v ?? null),
});

export interface CheckoutPreview {
  planCode: string;
  planName: string;
  cycle: 'MONTHLY' | 'YEARLY';
  subtotal: string;
  discount: string;
  value: string;
  dueDate: string | null;
  mode: 'SIMULATED' | 'SANDBOX' | 'PRODUCTION' | 'DISCONNECTED';
  quoteToken: string;
  /** Cupom aplicado e o desconto dele, além da promoção já contida em `discount`. */
  coupon: { code: string; discount: string } | null;
}

export const CHARGE_PROVIDER_LABEL: Record<string, string> = { ASAAS: 'Asaas', EFI: 'Efí Bank' };
/** Contas credenciadas antes da coluna `chargeProvider` são do Asaas. */
export const chargeProviderLabel = (provider: string | null | undefined) =>
  CHARGE_PROVIDER_LABEL[provider ?? 'ASAAS'] ?? provider ?? 'Asaas';

export const ASAAS_ENVIRONMENT_LABEL: Record<string, string> = {
  SANDBOX: 'Sandbox',
  PRODUCTION: 'Produção',
  SIMULATED: 'Simulado (demonstração)',
};

/** Ambiente do provedor para exibição (na Efí, o sandbox se chama homologação). */
export const chargeEnvironmentLabel = (
  provider: string | null | undefined,
  env: string | null | undefined,
) =>
  !env ? '' : provider === 'EFI' && env === 'SANDBOX' ? 'Homologação' : (ASAAS_ENVIRONMENT_LABEL[env] ?? env);

/** Preferências de emissão da conta (multa, juros, desconto, instruções), comuns aos provedores. */
export const chargeAccountSettingsSchema = z.object({
  finePct: z.coerce.number().min(0, 'Mínimo 0').max(10, 'Máximo 10').default(2),
  interestPct: z.coerce.number().min(0, 'Mínimo 0').max(10, 'Máximo 10').default(1),
  discount: z
    .object({
      value: z.coerce.number().min(0, 'Mínimo 0'),
      type: z.enum(['FIXED', 'PERCENTAGE']).default('PERCENTAGE'),
      dueDateLimitDays: z.coerce
        .number()
        .int('Informe um número inteiro.')
        .min(0, 'Mínimo 0')
        .max(60, 'Máximo 60')
        .default(0),
    })
    .superRefine((v, ctx) => {
      if (v.type === 'PERCENTAGE' && v.value >= 100)
        ctx.addIssue({ code: 'custom', path: ['value'], message: 'O desconto deve ser menor que 100%.' });
    })
    .nullable()
    .optional(),
  instructions: optText(500),
  notifyPayer: z.boolean().default(false),
  registerFees: z.boolean().default(true),
  /** Efí: dias após o vencimento em que o boleto ainda pode ser pago (vazio = padrão da Efí). */
  daysToWriteOff: z.coerce
    .number()
    .int('Informe um número inteiro.')
    .min(0, 'Mínimo 0')
    .max(120, 'Máximo 120')
    .nullable()
    .optional(),
});
export type ChargeAccountSettings = z.infer<typeof chargeAccountSettingsSchema>;

// ---------------- A2 — Cobranças avulsas do escritório (aba Financeiro › Cobranças) ----------------
/** Formas de pagamento da aba Cobranças; cada provedor oferece um subconjunto (`capabilities.billingTypes`). Carnê: Efí. */
export const CHARGE_BILLING_TYPES = ['UNDEFINED', 'BOLETO', 'CREDIT_CARD', 'PIX', 'CARNET'] as const;
export const CHARGE_BILLING_TYPE_LABEL: Record<string, string> = {
  UNDEFINED: 'Pergunte ao cliente',
  BOLETO: 'Boleto Bancário',
  CREDIT_CARD: 'Cartão de crédito',
  PIX: 'Pix',
  CARNET: 'Carnê',
  DEBIT_CARD: 'Cartão de débito',
  TRANSFER: 'Transferência',
  DEPOSIT: 'Depósito',
};
/** Situações agrupadas como no painel do Asaas; demais (estornos, chargeback…) ficam fora dos quatro blocos. */
export const CHARGE_GROUPS = ['RECEIVED', 'CONFIRMED', 'PENDING', 'OVERDUE'] as const;
export type ChargeGroup = (typeof CHARGE_GROUPS)[number];
export const CHARGE_GROUP_LABEL: Record<ChargeGroup, string> = {
  RECEIVED: 'Recebidas',
  CONFIRMED: 'Confirmadas',
  PENDING: 'Aguardando pagamento',
  OVERDUE: 'Vencidas',
};
export const CHARGE_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Aguardando pagamento',
  AWAITING_RISK_ANALYSIS: 'Pagamento em análise',
  RECEIVED: 'Recebida',
  RECEIVED_IN_CASH: 'Recebida em dinheiro',
  CONFIRMED: 'Confirmada',
  OVERDUE: 'Vencida',
  REFUNDED: 'Estornada',
  REFUND_REQUESTED: 'Estorno solicitado',
  REFUND_IN_PROGRESS: 'Estorno em processamento',
  CHARGEBACK_REQUESTED: 'Chargeback recebido',
  CHARGEBACK_DISPUTE: 'Em disputa de chargeback',
  AWAITING_CHARGEBACK_REVERSAL: 'Aguardando repasse da disputa',
  DUNNING_REQUESTED: 'Em negativação',
  DUNNING_RECEIVED: 'Recuperada',
};
export const CHARGE_INVOICE_STATUS_LABEL: Record<string, string> = {
  SCHEDULED: 'Agendada',
  AUTHORIZED: 'Emitida',
  PROCESSING_CANCELLATION: 'Cancelamento em processamento',
  CANCELED: 'Cancelada',
  CANCELLATION_DENIED: 'Cancelamento negado',
  ERROR: 'Erro na emissão',
};

const chargePct = z.coerce.number({ error: 'Valor inválido' }).min(0, 'Mínimo 0').max(100, 'Máximo 100');
const chargeAdjust = z.object({
  type: z.enum(['PERCENTAGE', 'FIXED']).default('PERCENTAGE'),
  value: z.coerce.number({ error: 'Valor inválido' }).min(0, 'Mínimo 0'),
});

const chargeFields = {
  accountId: z.string({ error: 'Selecione a conta.' }).min(1, 'Selecione a conta.'),
  billingType: z.enum(CHARGE_BILLING_TYPES, { error: 'Selecione a forma de pagamento.' }),
  value: money.refine((v) => Number(v) >= 5, 'Valor mínimo de R$ 5,00.'),
  dueDate: isoDate,
  interestPct: chargePct.default(0),
  fine: chargeAdjust.default({ type: 'PERCENTAGE', value: 0 }),
  discount: chargeAdjust
    .extend({ dueDateLimitDays: z.coerce.number().int().min(0).max(60).default(0) })
    .default({ type: 'PERCENTAGE', value: 0, dueDateLimitDays: 0 }),
  description: optText(500),
  postalService: z.boolean().default(false),
};
type ChargeAdjustable = {
  value: string;
  fine: { type: string; value: number };
  discount: { type: string; value: number };
  installmentCount?: number;
};
const checkAdjustments = (v: ChargeAdjustable, ctx: z.RefinementCtx) => {
  const parcel = Number(v.value) / (v.installmentCount ?? 1);
  if (v.fine.type === 'PERCENTAGE' && v.fine.value > 100)
    ctx.addIssue({ code: 'custom', path: ['fine', 'value'], message: 'Máximo 100%' });
  if (v.fine.type === 'FIXED' && v.fine.value >= parcel)
    ctx.addIssue({
      code: 'custom',
      path: ['fine', 'value'],
      message: 'A multa deve ser menor que o valor da parcela.',
    });
  if (v.discount.type === 'PERCENTAGE' && v.discount.value >= 100)
    ctx.addIssue({
      code: 'custom',
      path: ['discount', 'value'],
      message: 'O desconto deve ser menor que 100%.',
    });
  if (v.discount.type === 'FIXED' && v.discount.value >= parcel)
    ctx.addIssue({
      code: 'custom',
      path: ['discount', 'value'],
      message: 'O desconto deve ser menor que o valor da parcela.',
    });
};

export const tenantChargeSchema = z
  .object({
    ...chargeFields,
    contactId: z.string({ error: 'Selecione o cliente.' }).min(1, 'Selecione o cliente.'),
    installmentCount: z.coerce.number().int().min(1, 'Mínimo 1').max(12, 'Máximo 12 parcelas').default(1),
  })
  .superRefine((v, ctx) => {
    checkAdjustments(v, ctx);
    if (v.installmentCount > 1 && Number(v.value) / v.installmentCount < 5)
      ctx.addIssue({
        code: 'custom',
        path: ['installmentCount'],
        message: 'Cada parcela deve ser de no mínimo R$ 5,00.',
      });
  });

export const tenantChargeUpdateSchema = z.object(chargeFields).superRefine(checkAdjustments);

export const CHARGE_SOURCES = ['ORVYA', 'PROVIDER'] as const;
export type ChargeSource = (typeof CHARGE_SOURCES)[number];
export const CHARGE_SOURCE_LABEL: Record<ChargeSource, string> = {
  ORVYA: 'Emitida pelo Orvya',
  PROVIDER: 'Emitida fora do Orvya',
};

export const chargeResendSchema = z.object({
  accountId: z.string().min(1),
  email: z.string({ error: 'Informe o e-mail.' }).trim().email('E-mail inválido.').max(200),
});

export const chargeInvoiceSchema = z.object({
  accountId: z.string().min(1),
  serviceDescription: z
    .string({ error: 'Obrigatório' })
    .trim()
    .min(1, 'Obrigatório')
    .max(2000, 'Máximo 2000 caracteres'),
  observations: z
    .string()
    .trim()
    .max(1000, 'Máximo 1000 caracteres')
    .optional()
    .nullable()
    .transform((v) => v ?? ''),
  value: money.refine((v) => Number(v) > 0, 'Informe um valor maior que zero'),
  deductions: money.default('0.00'),
  effectiveDate: isoDate,
  municipalServiceId: optText(60),
  municipalServiceCode: optText(60),
  municipalServiceName: z
    .string({ error: 'Selecione o serviço municipal.' })
    .trim()
    .min(1, 'Selecione o serviço municipal.')
    .max(500),
  taxes: z.object({
    retainIss: z.boolean().default(false),
    iss: chargePct.default(0),
    pis: chargePct.default(0),
    cofins: chargePct.default(0),
    csll: chargePct.default(0),
    inss: chargePct.default(0),
    ir: chargePct.default(0),
  }),
});

// ---------------- Super Admin — cobranças ----------------
export const invoiceCreateSchema = z.object({
  operationId: z.string().uuid(),
  tenantId: z.string().min(1, 'Selecione o escritório.'),
  value: money.refine((v) => Number(v) >= 5, 'Valor mínimo de R$ 5,00.'),
  dueDate: isoDate,
  description: z.string().trim().min(1, 'Informe a descrição.').max(500),
  billingType: z
    .enum(BILLING_TYPES, { error: 'Selecione PIX, boleto ou cartão de crédito.' })
    .default(DEFAULT_BILLING_TYPE),
});
/** Avisos de atraso que a cobrança automática envia antes de suspender (o servidor aplica a mesma regra). */
export const DUNNING_NOTICES = 3;
export const dunningPolicySchema = z
  .object({
    enabled: z.boolean().default(true),
    reminderBeforeDueDays: z.array(z.coerce.number().int().min(0).max(90)).default([3]),
    overdueNoticeDays: z.array(z.coerce.number().int().min(0).max(90)).default([1, 5, 10]),
    suspendAfterDays: z.coerce.number().int().min(1).max(90).default(15),
    cancelAfterDays: z.coerce.number().int().min(0).max(365).default(60),
    notifyAllAdmins: z.boolean().default(true),
    skipComplimentary: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    for (const key of ['reminderBeforeDueDays', 'overdueNoticeDays'] as const)
      if (new Set(v[key]).size !== v[key].length)
        ctx.addIssue({ code: 'custom', path: [key], message: 'Não repita os dias.' });
    if (v.overdueNoticeDays.length > DUNNING_NOTICES)
      ctx.addIssue({
        code: 'custom',
        path: ['overdueNoticeDays'],
        message: 'Cadastre no máximo três avisos.',
      });
    if (v.overdueNoticeDays.some((day) => day >= v.suspendAfterDays))
      ctx.addIssue({
        code: 'custom',
        path: ['overdueNoticeDays'],
        message: 'Os avisos precisam sair antes da suspensão.',
      });
    if (v.cancelAfterDays !== 0 && v.cancelAfterDays <= v.suspendAfterDays)
      ctx.addIssue({
        code: 'custom',
        path: ['cancelAfterDays'],
        message: 'Deve ser maior que os dias para suspensão (ou 0 = nunca).',
      });
  });
export type DunningPolicy = z.infer<typeof dunningPolicySchema>;

export interface PlanChangePreview {
  current: { planCode: string; planName: string; cycle: string; price: string };
  next: { planCode: string; planName: string; cycle: string; price: string };
  when: 'NOW_PRORATA' | 'NOW_NO_CHARGE' | 'NEXT_RENEWAL';
  effectiveAt: string;
  renewalAt: string | null;
  prorationAmount: string;
  quoteToken: string;
  excess: { key: string; label: string; used: number; max: number }[];
}
