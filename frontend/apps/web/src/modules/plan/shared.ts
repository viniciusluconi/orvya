import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ME_KEY } from '@/lib/auth';
import { date, time } from '@/lib/format';
import type { Cycle, PlanCardData } from './PlanCards';

export interface PlanInvoice {
  id: string;
  kind: string;
  description: string | null;
  value: string;
  dueDate: string;
  status: string;
  billingType: string | null;
  invoiceUrl: string | null;
  bankSlipUrl: string | null;
  paidAt: string | null;
  failureReason?: string | null;
  simulated?: boolean;
}

export interface SubscriptionView {
  mode: 'SIMULATED' | 'SANDBOX' | 'PRODUCTION';
  /** A API aceita o cartão digitado no Orvya (`POST /subscription/invoices/:id/card`); ausente nas versões anteriores. */
  cardInApp?: boolean;
  tenant: {
    id: string;
    name: string;
    document: string | null;
    email: string | null;
    status: string;
    trialEndsAt: string | null;
    trialDaysLeft: number | null;
    readOnly: boolean;
    suspendedReason: string | null;
  };
  subscription: {
    id: string;
    status: string;
    cycle: Cycle;
    billingType: string | null;
    asaasSubscriptionId: string | null;
    isComplimentary: boolean;
    customPrice: string | null;
    value: string | null;
    monthlyValue: string | null;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    cancelAt: string | null;
    canceledAt: string | null;
    pendingPlan: { code: string; name: string } | null;
    pendingCycle: Cycle | null;
    pendingChangeAt: string | null;
    billingCustomer: Record<string, string | null> | null;
    plan: { id: string; code: string; name: string };
  } | null;
  openInvoice: PlanInvoice | null;
  overdueInvoice: PlanInvoice | null;
}

/** Dia civil em São Paulo, o fuso das cobranças da plataforma. */
const billingDay = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/**
 * Data em que o cancelamento passa a valer: o fim do período pago ou do teste. Sem nada pela frente (assinatura em atraso,
 * teste vencido), devolve `null`: o servidor encerra na hora. O período acaba quando o dia dele começa em São Paulo.
 */
export function cancelEnd({ subscription, tenant }: Pick<SubscriptionView, 'subscription' | 'tenant'>) {
  const period = subscription?.currentPeriodEnd;
  if (period && (Date.parse(period) > Date.now() || period.slice(0, 10) > billingDay())) return period;
  const trial = subscription?.status === 'TRIAL' ? tenant.trialEndsAt : null;
  return trial && Date.parse(trial) > Date.now() ? trial : null;
}

/** Renovação paga adiantada: o período gravado ainda vai começar e não é o atual. */
export const periodAhead = (start?: string | null) => !!start && start.slice(0, 10) > billingDay();

/** Momento em que o acesso termina: dia civil vale desde o começo dele; instante, na hora marcada. */
export const accessEnd = (at: string) =>
  at.length === 10 || /T00:00:00(\.0+)?Z$/.test(at)
    ? `no começo do dia ${date(at)}`
    : `em ${date(at)}, às ${time(at)}`;

export function usePlans() {
  return useQuery({
    queryKey: ['plans', 'public'],
    queryFn: ({ signal }) => api.get<PlanCardData[]>('/plans', undefined, { signal }),
  });
}

export function useSubscription(enabled: boolean) {
  const qc = useQueryClient();
  const previous = useRef<{ id: string; status: string } | null>(null);
  const query = useQuery({
    queryKey: ['subscription'],
    queryFn: ({ signal }) => api.get<SubscriptionView>('/subscription', undefined, { signal }),
    enabled,
    refetchInterval: (q) => (q.state.data?.subscription?.status === 'PENDING_PAYMENT' ? 10_000 : false),
  });
  const subscription = query.data?.subscription;
  useEffect(() => {
    if (!subscription) return;
    if (previous.current?.id === subscription.id && previous.current.status !== subscription.status) {
      void qc.invalidateQueries({ queryKey: ME_KEY });
      void qc.invalidateQueries({ queryKey: ['subscription', 'invoices'] });
    }
    previous.current = { id: subscription.id, status: subscription.status };
  }, [subscription?.id, subscription?.status, qc]);
  return query;
}
