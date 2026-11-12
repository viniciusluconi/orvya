import { useEffect, useRef, useState, type ReactNode } from 'react';
import { copyText } from '@/lib/clipboard';
import { Icon, Button, Field, IconButton, useToast } from '@orvya/ui';
import { BILLING_TYPE_LABEL, invoiceBillingTypeLabel } from '@orvya/shared';

// Tipos e utilitários das telas de cobrança do Super Admin (doc 06 §A.9).

export interface Invoice {
  id: string;
  tenant: { id: string; name: string } | null;
  subscriptionId: string | null;
  kind: 'SUBSCRIPTION' | 'PRORATION' | 'MANUAL';
  description: string | null;
  value: string;
  netValue: string | null;
  refundedValue: string | null;
  dueDate: string;
  status: string;
  billingType: string | null;
  paidAt: string | null;
  asaasPaymentId: string | null;
  invoiceUrl: string | null;
  bankSlipUrl: string | null;
  identificationField: string | null;
  canceledAt: string | null;
  createdAt: string;
  simulated: boolean;
  failureReason?: string | null;
  issuanceStatus?: 'ISSUED' | 'VERIFYING' | 'FAILED';
}

export interface PlanAdmin {
  latestRepriceId?: string | null;
  reprice?: { id: string; state: string } | null;
  id: string;
  code: string;
  name: string;
  description: string | null;
  audience: string | null;
  highlightTag: string | null;
  isPublic: boolean;
  isActive: boolean;
  sortOrder: number;
  trialDays: number;
  maxUsers: number;
  storageBytes: string;
  monitoredLawsuits: number;
  publicationNames: number;
  features: Record<string, boolean>;
  prices: { cycle: 'MONTHLY' | 'YEARLY'; value: string; promoValue: string | null; promoEndsAt?: string | null }[];
  addons: { id?: string; type: string; included: number; maxQuantity: number; unitPrice: string }[];
  subscribers: number;
  everSubscribed: boolean;
}

export const OPEN_STATUSES = ['PENDING', 'AWAITING_RISK_ANALYSIS', 'OVERDUE'];
export const PAID_STATUSES = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'];

/** Rótulo da forma de pagamento; `UNDEFINED` (fatura paga na página do provedor) usa a forma do plano quando conhecida. */
export const billingTypeLabel = (t?: string | null, preferred?: string | null) => invoiceBillingTypeLabel(t, preferred);
/** Formas de pagamento do plano: PIX, boleto ou cartão de crédito. */
export const BILLING_TYPE_OPTIONS = Object.entries(BILLING_TYPE_LABEL).map(([value, label]) => ({ value, label }));
/** Filtro de faturas: inclui as pagas na página do provedor (cartão e legadas), gravadas como `UNDEFINED`. */
export const INVOICE_BILLING_TYPE_OPTIONS = [...BILLING_TYPE_OPTIONS, { value: 'UNDEFINED', label: invoiceBillingTypeLabel('UNDEFINED') }];

/** Nomes amigáveis dos eventos enviados pelo provedor de pagamentos. */
const WEBHOOK_EVENT_LABEL: Record<string, string> = {
  PAYMENT_CREATED: 'Cobrança criada',
  PAYMENT_UPDATED: 'Cobrança atualizada',
  PAYMENT_CONFIRMED: 'Pagamento confirmado',
  PAYMENT_RECEIVED: 'Pagamento recebido',
  PAYMENT_OVERDUE: 'Pagamento vencido',
  PAYMENT_DELETED: 'Cobrança removida',
  PAYMENT_RESTORED: 'Cobrança restaurada',
  PAYMENT_AUTHORIZED: 'Pagamento autorizado',
  PAYMENT_AWAITING_RISK_ANALYSIS: 'Em análise de risco',
  PAYMENT_APPROVED_BY_RISK_ANALYSIS: 'Aprovado na análise de risco',
  PAYMENT_REPROVED_BY_RISK_ANALYSIS: 'Reprovado na análise de risco',
  PAYMENT_CREDIT_CARD_CAPTURE_REFUSED: 'Captura do cartão recusada',
  PAYMENT_REFUNDED: 'Pagamento estornado',
  PAYMENT_PARTIALLY_REFUNDED: 'Pagamento estornado em parte',
  PAYMENT_REFUND_IN_PROGRESS: 'Estorno em andamento',
  PAYMENT_REFUND_DENIED: 'Estorno recusado',
  PAYMENT_RECEIVED_IN_CASH_UNDONE: 'Recebimento em dinheiro desfeito',
  PAYMENT_CHARGEBACK_REQUESTED: 'Contestação aberta',
  PAYMENT_CHARGEBACK_DISPUTE: 'Contestação em disputa',
  PAYMENT_AWAITING_CHARGEBACK_REVERSAL: 'Aguardando reversão da contestação',
  PAYMENT_BANK_SLIP_VIEWED: 'Boleto visualizado',
  PAYMENT_CHECKOUT_VIEWED: 'Página de pagamento visualizada',
  SUBSCRIPTION_CREATED: 'Assinatura criada',
  SUBSCRIPTION_UPDATED: 'Assinatura atualizada',
  SUBSCRIPTION_INACTIVATED: 'Assinatura inativada',
  SUBSCRIPTION_DELETED: 'Assinatura removida',
};
export const webhookEventLabel = (event: string) => WEBHOOK_EVENT_LABEL[event] ?? event;
export const WEBHOOK_EVENT_OPTIONS = Object.entries(WEBHOOK_EVENT_LABEL).map(([value, label]) => ({ value, label }));

/** Botão de copiar para a área de transferência. */
export function CopyButton({ text, label = 'Copiar', asButton, size = 'sm' }: { text: string | null | undefined; label?: string; asButton?: boolean; size?: 'sm' | 'lg' }) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!text) return null;
  const copy = async () => {
    if (await copyText(text, toast)) {
      setDone(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 1500);
    }
  };
  if (asButton)
    return (
      <Button variant="outline" size={size} icon={done ? <Icon name="check" /> : <Icon name="content_copy" />} onClick={copy}>
        {label}
      </Button>
    );
  return (
    <IconButton label={label} onClick={copy}>
      {done ? <Icon name="check" /> : <Icon name="content_copy" />}
    </IconButton>
  );
}

export function FilterItem({ label, children, width = 180 }: { label: string; children: ReactNode; width?: number | string }) {
  return (
    // No celular os filtros se distribuem dois por linha, ocupando a largura toda (sem larguras soltas de desktop).
    <div className="max-w-full max-sm:flex-[1_1_9rem]" style={{ width }}>
      <Field label={label}>{children}</Field>
    </div>
  );
}

/** Valor mensal equivalente e economia do anual (doc 05 §4.5 — replica o cálculo observado). */
export function annualInfo(monthly?: string | null, yearly?: string | null) {
  const m = Number(monthly ?? 0);
  const y = Number(yearly ?? 0);
  return { perMonth: y / 12, savings: Math.max(0, m * 12 - y) };
}
