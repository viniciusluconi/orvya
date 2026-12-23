import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, invoiceOf, pause, renderPlan, subscriptionOf } from './planTestKit';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({ user: { id: 'u1', name: 'Maria', phone: null }, tenant: null, plan: null }),
  usePerms: () => ({ can: () => true }),
  useRefreshMe: () => vi.fn(),
}));
vi.mock('../admin/AdminTabs', () => ({ AdminTabs: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const summary = () => screen.findByRole('complementary', { name: 'Resumo do pedido' });

describe('02-3b-01: trocar a contratação em aberto', () => {
  const swap = async (entry: string, before: string) => {
    // O código do checkout já carregado, como em quem passou por ele: a navegação ganha da releitura da assinatura.
    await import('./CheckoutPage');
    const { state, post } = fakeApi({
      subscription: subscriptionOf('PENDING_PAYMENT'),
      invoices: [invoiceOf()],
    });
    state.del = () => {
      state.subscription = subscriptionOf(before, { asaasSubscriptionId: null, billingType: null });
      state.invoices = [];
      state.delay = 300;
      return state.subscription;
    };
    const { router } = renderPlan(entry);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Trocar para este plano' })).at(-1)!);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar e escolher outro' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/plan/checkout'));
    await pause(700);
    return post;
  };

  it.each(['TRIAL', 'ACTIVE'])('abre o plano escolhido, e não o antigo (antes %s)', async (before) => {
    await swap('/app/plan', before);
    expect(within(await summary()).getByRole('heading', { name: 'Plano PlanoB' })).toBeTruthy();
    expect(screen.queryByText('Pagamento confirmado')).toBeNull();
    expect(screen.getByRole('button', { name: /^Pagar R\$\s200,00/ })).toBeTruthy();
  });

  it('troca só o período no mesmo plano', async () => {
    const post = await swap('/app/plan?cycle=YEARLY', 'TRIAL');
    await summary();
    expect(
      post.mock.calls.filter(([path]) => path === '/subscription/checkout/preview').at(-1)![1],
    ).toMatchObject({ cycle: 'YEARLY' });
  });

  it.each(['TRIAL', 'ACTIVE'])(
    'contratação cancelada em outra aba não vira pagamento confirmado (volta a %s)',
    async (before) => {
      const { state } = fakeApi({ subscription: subscriptionOf('PENDING_PAYMENT'), invoices: [invoiceOf()] });
      const { client } = renderPlan('/app/plan/checkout');
      await summary();
      state.subscription = subscriptionOf(before, { asaasSubscriptionId: null });
      state.invoices = [];
      await client.refetchQueries({ queryKey: ['subscription'] });
      expect(await screen.findByText('Contratação encerrada')).toBeTruthy();
      expect(screen.queryByText('Pagamento confirmado')).toBeNull();
      expect(screen.getByRole('link', { name: 'Ver plano atual' }).getAttribute('href')).toBe('/app/plan');
    },
  );

  it('pagamento confirmado com a página aberta continua aparecendo', async () => {
    const { state } = fakeApi({ subscription: subscriptionOf('PENDING_PAYMENT'), invoices: [invoiceOf()] });
    const { client } = renderPlan('/app/plan/checkout');
    await summary();
    state.subscription = subscriptionOf('ACTIVE');
    await client.refetchQueries({ queryKey: ['subscription'] });
    expect(await screen.findByText('Pagamento confirmado')).toBeTruthy();
  });

  it('desistir no próprio checkout volta aos planos', async () => {
    const { state } = fakeApi({ subscription: subscriptionOf('PENDING_PAYMENT'), invoices: [invoiceOf()] });
    state.del = () => {
      state.invoices = [];
      return (state.subscription = subscriptionOf('TRIAL'));
    };
    const { router } = renderPlan('/app/plan/checkout');
    fireEvent.click(await screen.findByRole('button', { name: 'Desistir da contratação' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Desistir da contratação' }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/plan'));
  });
});
