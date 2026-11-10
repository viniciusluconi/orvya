import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import type { CheckoutPreview } from '@orvya/shared';
import { NavigationCoordinator } from '@/app/NavigationCoordinator';
import { api, ApiError } from '@/lib/api';
import CheckoutPage from './CheckoutPage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true }),
  useRefreshMe: () => vi.fn(),
}));

const plan = { id: 'p1', code: 'SMART', name: 'Smart', maxUsers: 3, storageBytes: '1073741824', monitoredLawsuits: 100, publicationNames: 1, features: {}, prices: { MONTHLY: { value: '100.00' }, YEARLY: { value: '1000.00' } } };
const subscription = {
  mode: 'SIMULATED',
  tenant: { id: 't1', name: 'Escritório Alfa', document: '52998224725', email: 'alfa@example.test', status: 'TRIAL', trialEndsAt: null, trialDaysLeft: 5, readOnly: false, suspendedReason: null },
  subscription: null, openInvoice: null, overdueInvoice: null,
};
const preview = (over: Partial<CheckoutPreview> = {}): CheckoutPreview => ({ planCode: 'SMART', planName: 'Smart', cycle: 'MONTHLY', subtotal: '100.00', discount: '0.00', value: '100.00', dueDate: '2026-11-10', mode: 'PRODUCTION', quoteToken: 'a'.repeat(64), coupon: null, ...over });
const withCoupon = preview({ discount: '20.00', value: '80.00', quoteToken: 'b'.repeat(64), coupon: { code: 'PROMO20', discount: '20.00' } });
const refused = (message: string) => new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', { fieldErrors: [{ path: 'couponCode', message }] });

function renderPage(entry = '/app/plan/checkout?plan=SMART&cycle=MONTHLY', onPost?: (path: string, body: Record<string, unknown>) => unknown) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/plans') return [plan] as never;
    if (path === '/subscription') return subscription as never;
    return [] as never;
  });
  const post = vi.spyOn(api, 'post').mockImplementation(async (path, body) => {
    const handled = onPost?.(path, body as Record<string, unknown>);
    if (handled !== undefined) return handled as never;
    if (path === '/subscription/checkout/preview') {
      const code = (body as { couponCode?: string | null }).couponCode;
      if (!code) return preview() as never;
      if (code === 'PROMO20') return withCoupon as never;
      throw refused('Cupom inválido ou expirado.');
    }
    throw new Error(`POST inesperado: ${path}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter([{ element: <NavigationCoordinator />, children: [{ path: '/app/plan/checkout', element: <CheckoutPage /> }] }], { initialEntries: [entry] });
  render(<QueryClientProvider client={client}><FeedbackProvider><RouterProvider router={router} /></FeedbackProvider></QueryClientProvider>);
  return post;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const summary = () => screen.findByRole('complementary', { name: 'Resumo do pedido' });

describe('cupom no checkout', () => {
  it('aplica, mostra o desconto sem aviso de condições alteradas e pode remover', async () => {
    renderPage();
    const aside = await summary();
    await within(aside).findByText('R$ 100,00', { exact: false, selector: 'strong' });
    fireEvent.change(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), { target: { value: 'promo20' } });
    fireEvent.click(within(aside).getByRole('button', { name: 'Aplicar' }));
    expect(await within(aside).findByText('Cupom PROMO20 aplicado')).toBeTruthy();
    expect(within(aside).getByText('Cupom PROMO20')).toBeTruthy();
    expect(within(aside).getByText('− R$ 20,00', { exact: false })).toBeTruthy();
    expect(within(aside).queryByText('Desconto do plano')).toBeNull();
    expect(within(aside).queryByText('Condições atualizadas')).toBeNull();
    fireEvent.click(within(aside).getByRole('button', { name: 'Remover' }));
    await within(aside).findByRole('textbox', { name: 'Cupom de desconto' });
    await within(aside).findByText('R$ 100,00', { exact: false, selector: 'strong' });
  });

  it('cupom recusado no outro ciclo volta a valer ao retornar ao ciclo em que é aceito', async () => {
    renderPage('/app/plan/checkout?plan=SMART&cycle=MONTHLY', (path, body) => {
      if (path !== '/subscription/checkout/preview') return undefined;
      if (body.cycle === 'YEARLY') {
        if (body.couponCode) throw refused('Este cupom não vale para o ciclo escolhido.');
        return preview({ cycle: 'YEARLY', subtotal: '1000.00', value: '1000.00', quoteToken: 'c'.repeat(64) });
      }
      return undefined;
    });
    const aside = await summary();
    await within(aside).findByText('R$ 100,00', { exact: false, selector: 'strong' });
    fireEvent.change(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), { target: { value: 'promo20' } });
    fireEvent.click(within(aside).getByRole('button', { name: 'Aplicar' }));
    await within(aside).findByText('Cupom PROMO20 aplicado');
    fireEvent.click(within(aside).getByRole('button', { name: /^Anual/ }));
    expect(await within(aside).findByText('Este cupom não vale para o ciclo escolhido.')).toBeTruthy();
    fireEvent.click(within(aside).getByRole('button', { name: 'Mensal' }));
    expect(await within(aside).findByText('Cupom PROMO20 aplicado')).toBeTruthy();
    expect(within(aside).queryByText('Este cupom não vale para o ciclo escolhido.')).toBeNull();
  });

  it('cupom recusado mostra o motivo e mantém a contratação sem desconto', async () => {
    renderPage();
    const aside = await summary();
    await within(aside).findByText('R$ 100,00', { exact: false, selector: 'strong' });
    fireEvent.change(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), { target: { value: 'ERRADO' } });
    fireEvent.click(within(aside).getByRole('button', { name: 'Aplicar' }));
    expect(await within(aside).findByText('Cupom inválido ou expirado.')).toBeTruthy();
    expect(await within(aside).findByText('R$ 100,00', { exact: false, selector: 'strong' })).toBeTruthy();
    expect(within(aside).queryByText('Não foi possível confirmar os valores.')).toBeNull();
  });

  it('formato inválido é recusado sem consultar a API', async () => {
    const post = renderPage();
    const aside = await summary();
    await within(aside).findByText('R$ 100,00', { exact: false, selector: 'strong' });
    const calls = post.mock.calls.length;
    fireEvent.change(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), { target: { value: 'A' } });
    fireEvent.keyDown(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), { key: 'Enter' });
    expect(await within(aside).findByText('Use de 3 a 30 letras, números, hífen ou sublinhado.')).toBeTruthy();
    expect(post.mock.calls.length).toBe(calls);
  });

  it('aceita o cupom pela URL e envia o código com a cotação certa', async () => {
    const post = renderPage('/app/plan/checkout?plan=SMART&cycle=MONTHLY&cupom=promo20', (path) => (path === '/subscription/checkout' ? { subscription: { status: 'PENDING_PAYMENT', plan: { name: 'Smart' }, cycle: 'MONTHLY' }, invoice: null, simulated: false } : undefined));
    const aside = await summary();
    expect(await within(aside).findByText('Cupom PROMO20 aplicado')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /Confirmar|Contratar|Ativar|Pagar|Continuar/ })[0]);
    await waitFor(() => expect(post.mock.calls.some(([path]) => path === '/subscription/checkout')).toBe(true));
    expect(post.mock.calls.find(([path]) => path === '/subscription/checkout')![1]).toMatchObject({ planCode: 'SMART', couponCode: 'PROMO20', quoteToken: 'b'.repeat(64) });
  });

  it('cupom esgotado na confirmação volta ao preço normal e explica o motivo', async () => {
    renderPage('/app/plan/checkout?plan=SMART&cycle=MONTHLY&cupom=promo20', (path) => {
      if (path === '/subscription/checkout') throw refused('Cupom inválido ou expirado.');
      return undefined;
    });
    const aside = await summary();
    await within(aside).findByText('Cupom PROMO20 aplicado');
    fireEvent.click(screen.getAllByRole('button', { name: /Confirmar|Contratar|Ativar|Pagar|Continuar/ })[0]);
    expect(await within(aside).findByText('Cupom inválido ou expirado.')).toBeTruthy();
    expect(await within(aside).findByRole('textbox', { name: 'Cupom de desconto' })).toBeTruthy();
  });
});
