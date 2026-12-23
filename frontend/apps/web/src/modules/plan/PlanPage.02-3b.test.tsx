import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, invoiceOf, renderPlan, subscriptionOf } from './planTestKit';

const me = vi.hoisted(() => ({ tenant: {} as Record<string, unknown>, plan: null as unknown }));
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({ user: { id: 'u1', name: 'Maria', phone: null }, ...me }),
  usePerms: () => ({ can: () => true }),
  useRefreshMe: () => vi.fn(),
}));
vi.mock('../admin/AdminTabs', () => ({ AdminTabs: () => null }));

beforeEach(() => {
  me.tenant = { status: 'ACTIVE', trialDaysLeft: null, readOnly: false };
  me.plan = null;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const card = async () =>
  (await screen.findByText('Sua assinatura')).closest<HTMLElement>('[data-slot=card]')!;

describe('264.c: Pix da renovação', () => {
  it('a confirmação aparece sozinha na janela e na lista', async () => {
    const { state } = fakeApi({ subscription: subscriptionOf('ACTIVE'), invoices: [invoiceOf()] });
    renderPlan('/app/plan');
    fireEvent.click(within(await card()).getByRole('button', { name: 'Pagar fatura' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pagar fatura' });
    await within(dialog).findByText('A confirmação aparece aqui automaticamente.');
    state.invoices = [
      invoiceOf({ status: 'RECEIVED', billingType: 'PIX', paidAt: '2026-12-23T00:00:00.000Z' }),
    ];
    expect(await within(dialog).findByText('Pagamento confirmado', {}, { timeout: 14_000 })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Copiar código' })).toBeNull();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Fechar' })[0]);
    expect(await screen.findByText('Recebida')).toBeTruthy();
    await waitFor(async () =>
      expect(within(await card()).queryByRole('button', { name: 'Pagar fatura' })).toBeNull(),
    );
  }, 25_000);

  it('cartão reprovado depois da análise volta ao formulário com o motivo', async () => {
    const { state } = fakeApi({
      subscription: subscriptionOf('ACTIVE', { billingType: 'CREDIT_CARD' }),
      invoices: [invoiceOf()],
    });
    const { client } = renderPlan('/app/plan');
    fireEvent.click(within(await card()).getByRole('button', { name: 'Pagar fatura' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pagar fatura' });
    state.invoices = [invoiceOf({ status: 'AWAITING_RISK_ANALYSIS' })];
    await client.refetchQueries({ queryKey: ['subscription', 'invoices'] });
    expect(await within(dialog).findByText('Pagamento em análise')).toBeTruthy();
    state.invoices = [invoiceOf({ failureReason: 'Pagamento reprovado na análise de risco.' })];
    await client.refetchQueries({ queryKey: ['subscription', 'invoices'] });
    expect(await within(dialog).findByText(/Pagamento reprovado na análise de risco\./)).toBeTruthy();
    expect(within(dialog).getByLabelText(/Número do cartão/)).toBeTruthy();
  });
});
