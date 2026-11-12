import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ME_KEY } from '@/lib/auth';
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
