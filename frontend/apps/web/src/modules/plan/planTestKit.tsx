import { act, render } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { NavigationCoordinator } from '@/app/NavigationCoordinator';
import { api } from '@/lib/api';
import { createAppQueryClient } from '@/lib/queryClient';
import { routes } from './routes';
import type { PlanCardData } from './PlanCards';
import type { PlanInvoice, SubscriptionView } from './shared';

/*
 * Telas de Plano e de contratação sobre uma API de mentira com estado: a assinatura, as faturas e as falhas mudam no
 * meio do teste, com o cliente de consultas do app (as mesmas novas tentativas da produção).
 */

export type Subscription = NonNullable<SubscriptionView['subscription']>;

const plan = (code: string, name: string, monthly: string, yearly: string): PlanCardData => ({
  id: code,
  code,
  name,
  audience: null,
  maxUsers: 3,
  monitoredLawsuits: 100,
  publicationNames: 1,
  features: {},
  addons: [{ type: 'EXTRA_USER', unitPrice: '10.00', included: 2, maxQuantity: 5 }],
  prices: { MONTHLY: { value: monthly }, YEARLY: { value: yearly } },
});
export const PLANS = [plan('A', 'PlanoA', '100.00', '1000.00'), plan('B', 'PlanoB', '200.00', '2000.00')];

export const subscriptionOf = (status: string, over: Partial<Subscription> = {}): Subscription => ({
  id: 's1',
  status,
  cycle: 'MONTHLY',
  billingType: 'PIX',
  asaasSubscriptionId: ['TRIAL', 'CANCELED'].includes(status) ? null : 'sub_1',
  isComplimentary: false,
  customPrice: null,
  value: '100.00',
  monthlyValue: '100.00',
  currentPeriodStart: null,
  currentPeriodEnd: null,
  cancelAt: null,
  canceledAt: null,
  pendingPlan: null,
  pendingCycle: null,
  pendingChangeAt: null,
  billingCustomer: {
    name: 'Escritório Alfa',
    cpfCnpj: '52998224725',
    email: 'alfa@example.test',
    phone: '45998094531',
    postalCode: '85851000',
    address: 'Rua das Flores',
    addressNumber: '100',
    province: 'Centro',
    city: 'Foz do Iguaçu',
    state: 'PR',
  },
  plan: { id: 'A', code: 'A', name: 'PlanoA' },
  ...over,
});

export const invoiceOf = (over: Partial<PlanInvoice> = {}): PlanInvoice => ({
  id: 'inv1',
  kind: 'SUBSCRIPTION',
  description: null,
  value: '100.00',
  dueDate: '2027-01-10T00:00:00.000Z',
  status: 'PENDING',
  billingType: 'UNDEFINED',
  invoiceUrl: 'https://provedor.example.test/i/inv1',
  bankSlipUrl: null,
  paidAt: null,
  ...over,
});

const tenantOf = (over: Partial<SubscriptionView['tenant']> = {}): SubscriptionView['tenant'] => ({
  id: 't1',
  name: 'Escritório Alfa',
  document: '52998224725',
  email: 'alfa@example.test',
  status: 'TRIAL',
  trialEndsAt: '2099-01-10T15:30:00.000Z',
  trialDaysLeft: 5,
  readOnly: false,
  suspendedReason: null,
  ...over,
});

export interface FakeApi {
  mode: SubscriptionView['mode'];
  tenant: SubscriptionView['tenant'];
  subscription: Subscription | null;
  invoices: PlanInvoice[];
  suggestedCoupon: string | null;
  /** Demora de `GET /subscription`, em milissegundos. */
  delay: number;
  /** Demora de `GET /subscription/invoices`, em milissegundos. */
  invoicesDelay: number;
  /** Falha das leituras da assinatura e das faturas, enquanto houver. */
  failure: Error | null;
  /** Escritas: devolve a resposta ou lança; sem resposta, valem as de sempre (prévia da contratação e desistência). */
  post: (path: string, body: Record<string, unknown>) => unknown;
  del: (path: string) => unknown;
}

export function fakeApi(
  over: Partial<Omit<FakeApi, 'tenant'>> & { tenant?: Partial<FakeApi['tenant']> } = {},
) {
  const { tenant, ...rest } = over;
  const state: FakeApi = {
    mode: 'PRODUCTION',
    tenant: tenantOf(tenant),
    subscription: null,
    invoices: [],
    suggestedCoupon: null,
    delay: 0,
    invoicesDelay: 0,
    failure: null,
    post: () => undefined,
    del: () => undefined,
    ...rest,
  };
  const isOpen = (i: PlanInvoice) => ['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS'].includes(i.status);
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/plans') return PLANS as never;
    if (path === '/subscription/suggested-coupon') return { couponCode: state.suggestedCoupon } as never;
    if (path.endsWith('/pix'))
      return { payload: 'PIXCODE', encodedImage: 'iVBORw0KGgo=', expirationDate: null } as never;
    if (path.endsWith('/boleto'))
      return { identificationField: '123', bankSlipUrl: null, dueDate: '2027-01-10T00:00:00.000Z' } as never;
    if (state.failure) throw state.failure;
    if (path === '/subscription/invoices') {
      const list = state.invoices;
      if (state.invoicesDelay) await new Promise((resolve) => setTimeout(resolve, state.invoicesDelay));
      return list as never;
    }
    const view = {
      mode: state.mode,
      cardInApp: true,
      tenant: state.tenant,
      subscription: state.subscription,
      openInvoice: state.invoices.find(isOpen) ?? null,
      overdueInvoice: state.invoices.find((i) => i.status === 'OVERDUE') ?? null,
    };
    if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
    return view as never;
  });
  const post = vi.spyOn(api, 'post').mockImplementation(async (path, body) => {
    const data = (body ?? {}) as Record<string, unknown>;
    const handled = await state.post(path, data);
    if (handled !== undefined) return handled as never;
    if (path !== '/subscription/checkout/preview') throw new Error(`POST inesperado: ${path}`);
    const card = PLANS.find((p) => p.code === data.planCode)!;
    const value = card.prices[data.cycle as 'MONTHLY' | 'YEARLY']!.value;
    return {
      planCode: card.code,
      planName: card.name,
      cycle: data.cycle,
      subtotal: value,
      discount: '0.00',
      value,
      dueDate: '2027-01-10',
      mode: state.mode,
      quoteToken: 'a'.repeat(64),
      coupon: null,
    } as never;
  });
  vi.spyOn(api, 'del').mockImplementation(async (path) => (await state.del(path)) as never);
  return { state, post };
}

export function renderPlan(entry: string) {
  const client = createAppQueryClient();
  const router = createMemoryRouter(
    [{ element: <NavigationCoordinator />, children: [{ path: '/app', children: routes }] }],
    { initialEntries: [entry] },
  );
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { client, router };
}

export const pause = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
