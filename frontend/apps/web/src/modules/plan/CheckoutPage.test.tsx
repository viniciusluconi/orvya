import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import type { CheckoutPreview } from '@orvya/shared';
import { NavigationCoordinator } from '@/app/NavigationCoordinator';
import { api, ApiError } from '@/lib/api';
import CheckoutPage from './CheckoutPage';

const auth = vi.hoisted(() => ({ phone: null as string | null }));
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({ user: { id: 'u1', name: 'Maria', phone: auth.phone } }),
  usePerms: () => ({ can: () => true }),
  useRefreshMe: () => vi.fn(),
}));

const plan = {
  id: 'p1',
  code: 'SMART',
  name: 'Smart',
  highlightTag: 'Mais popular',
  audience: 'Para escritórios com equipe.',
  maxUsers: 3,
  monitoredLawsuits: 100,
  publicationNames: 1,
  features: {},
  prices: { MONTHLY: { value: '100.00' }, YEARLY: { value: '1000.00' } },
};
const subscription = {
  mode: 'SIMULATED',
  tenant: {
    id: 't1',
    name: 'Escritório Alfa',
    document: '52998224725',
    email: 'alfa@example.test',
    status: 'TRIAL',
    trialEndsAt: null,
    trialDaysLeft: 5,
    readOnly: false,
    suspendedReason: null,
  },
  subscription: null,
  openInvoice: null,
  overdueInvoice: null,
};
const preview = (over: Partial<CheckoutPreview> = {}): CheckoutPreview => ({
  planCode: 'SMART',
  planName: 'Smart',
  cycle: 'MONTHLY',
  subtotal: '100.00',
  discount: '0.00',
  value: '100.00',
  dueDate: '2026-11-10',
  mode: 'PRODUCTION',
  quoteToken: 'a'.repeat(64),
  coupon: null,
  ...over,
});
const withCoupon = preview({
  discount: '20.00',
  value: '80.00',
  quoteToken: 'b'.repeat(64),
  coupon: { code: 'PROMO20', discount: '20.00' },
});
const refused = (message: string) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
    fieldErrors: [{ path: 'couponCode', message }],
  });
const pendingSub = (billingType: string) => ({
  id: 's1',
  status: 'PENDING_PAYMENT',
  cycle: 'MONTHLY',
  billingType,
  asaasSubscriptionId: 'sub_1',
  isComplimentary: false,
  value: '100.00',
  billingCustomer: null,
  plan: { id: 'p1', code: 'SMART', name: 'Smart' },
});
const firstInvoice = {
  id: 'inv1',
  invoiceUrl: 'https://sandbox.asaas.com/i/inv1',
  bankSlipUrl: null,
  dueDate: '2026-11-10',
  value: '100.00',
};

type Handler = (path: string, body: Record<string, unknown>) => unknown;

function renderPage(
  entry = '/app/plan/checkout?plan=SMART&cycle=MONTHLY',
  onPost?: Handler,
  view: Record<string, unknown> = subscription,
  onGet?: (path: string) => unknown,
) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    const handled = onGet?.(path);
    if (handled !== undefined) return handled as never;
    if (path === '/plans') return [plan] as never;
    if (path === '/subscription') return view as never;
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
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      {
        element: <NavigationCoordinator />,
        children: [{ path: '/app/plan/checkout', element: <CheckoutPage /> }],
      },
    ],
    { initialEntries: [entry] },
  );
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return post;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  auth.phone = null;
});
const summary = () => screen.findByRole('complementary', { name: 'Resumo do pedido' });
const payButton = () => screen.findByRole('button', { name: /^Pagar|^Gerar|^Continuar|^Ativar/ });
const openCoupon = (aside: HTMLElement) =>
  fireEvent.click(within(aside).getByRole('button', { name: 'Tem um cupom de desconto?' }));

function fillCard(number = '4539656048392220') {
  const field = (label: RegExp) => screen.getByLabelText(label);
  fireEvent.change(field(/Número do cartão/), { target: { value: number } });
  fireEvent.change(field(/^Validade/), { target: { value: '1230' } });
  fireEvent.change(field(/^CVV/), { target: { value: '737' } });
  fireEvent.change(field(/Nome impresso no cartão/), { target: { value: 'Maria Titular' } });
  fireEvent.change(field(/^Celular/), { target: { value: '45998094531' } });
  fireEvent.change(field(/^CEP/), { target: { value: '85851000' } });
  fireEvent.change(field(/Número do endereço/), { target: { value: '100' } });
}

describe('cupom no checkout', () => {
  it('aplica, mostra o desconto sem aviso de condições alteradas e pode remover', async () => {
    renderPage();
    const aside = await summary();
    await within(aside).findByText('R$ 100,00', { exact: false, selector: 'strong' });
    openCoupon(aside);
    fireEvent.change(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), {
      target: { value: 'promo20' },
    });
    fireEvent.click(within(aside).getByRole('button', { name: 'Aplicar' }));
    expect(await within(aside).findByText('Cupom PROMO20 aplicado')).toBeTruthy();
    expect(within(aside).getByText('Cupom PROMO20')).toBeTruthy();
    expect(within(aside).getByText('− R$ 20,00', { exact: false })).toBeTruthy();
    expect(within(aside).queryByText('Desconto promocional')).toBeNull();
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
        return preview({
          cycle: 'YEARLY',
          subtotal: '1000.00',
          value: '1000.00',
          quoteToken: 'c'.repeat(64),
        });
      }
      return undefined;
    });
    const aside = await summary();
    await within(aside).findByText('R$ 100,00', { exact: false, selector: 'strong' });
    openCoupon(aside);
    fireEvent.change(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), {
      target: { value: 'promo20' },
    });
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
    openCoupon(aside);
    fireEvent.change(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), {
      target: { value: 'ERRADO' },
    });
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
    openCoupon(aside);
    fireEvent.change(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), {
      target: { value: 'A' },
    });
    fireEvent.keyDown(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), { key: 'Enter' });
    expect(
      await within(aside).findByText('Use de 3 a 30 letras, números, hífen ou sublinhado.'),
    ).toBeTruthy();
    expect(post.mock.calls.length).toBe(calls);
  });

  it('aceita o cupom pela URL e envia o código com a cotação certa', async () => {
    const post = renderPage('/app/plan/checkout?plan=SMART&cycle=MONTHLY&cupom=promo20', (path) =>
      path === '/subscription/checkout'
        ? {
            subscription: { status: 'PENDING_PAYMENT', plan: { name: 'Smart' }, cycle: 'MONTHLY' },
            invoice: null,
            simulated: false,
          }
        : undefined,
    );
    const aside = await summary();
    expect(await within(aside).findByText('Cupom PROMO20 aplicado')).toBeTruthy();
    fireEvent.click(await payButton());
    await waitFor(() =>
      expect(post.mock.calls.some(([path]) => path === '/subscription/checkout')).toBe(true),
    );
    expect(post.mock.calls.find(([path]) => path === '/subscription/checkout')![1]).toMatchObject({
      planCode: 'SMART',
      couponCode: 'PROMO20',
      quoteToken: 'b'.repeat(64),
    });
  });

  it('cupom esgotado na confirmação volta ao preço normal e explica o motivo', async () => {
    renderPage('/app/plan/checkout?plan=SMART&cycle=MONTHLY&cupom=promo20', (path) => {
      if (path === '/subscription/checkout') throw refused('Cupom inválido ou expirado.');
      return undefined;
    });
    const aside = await summary();
    await within(aside).findByText('Cupom PROMO20 aplicado');
    fireEvent.click(await payButton());
    expect(await within(aside).findByText('Cupom inválido ou expirado.')).toBeTruthy();
    expect(await within(aside).findByRole('textbox', { name: 'Cupom de desconto' })).toBeTruthy();
  });
});

describe('pagamento dentro do checkout', () => {
  const inApp = { ...subscription, cardInApp: true };

  it('traz o celular do cadastro na cobrança e no titular do cartão, sem pedir de novo', async () => {
    auth.phone = '45999991234';
    renderPage(undefined, undefined, inApp);
    await summary();
    // O titular do cartão começa com o número da conta, sem ninguém digitar.
    const holder = () => screen.getByLabelText(/^Celular/) as HTMLInputElement;
    expect(holder().value).toBe('(45) 99999-1234');
    // E a cobrança também, nos campos que o "Alterar" abre.
    fireEvent.click(screen.getByRole('button', { name: 'Alterar' }));
    expect((document.getElementById('co-phone') as HTMLInputElement).value).toBe('(45) 99999-1234');
    cleanup();
    auth.phone = null;
    renderPage(undefined, undefined, inApp);
    await summary();
    expect(holder().value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Alterar' }));
    expect((document.getElementById('co-phone') as HTMLInputElement).value).toBe('');
  });

  it('mostra o resumo como na vitrine: selo, economia do anual e o total de hoje', async () => {
    renderPage(
      '/app/plan/checkout?plan=SMART&cycle=YEARLY',
      (path, body) =>
        path === '/subscription/checkout/preview' && body.cycle === 'YEARLY'
          ? preview({ cycle: 'YEARLY', subtotal: '1000.00', value: '1000.00' })
          : undefined,
      inApp,
    );
    const aside = await summary();
    expect(within(aside).queryByText('Mais popular')).toBeNull();
    expect(within(aside).getByRole('button', { name: 'Anual −16%' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(await within(aside).findByText('Economia em relação ao mensal')).toBeTruthy();
    expect(within(aside).getByText('− R$ 200,00', { exact: false })).toBeTruthy();
    expect(within(aside).getByText('R$ 83,33/mês', { exact: false })).toBeTruthy();
    expect(within(aside).getByText('Total hoje')).toBeTruthy();
    expect(within(aside).getByText('R$ 1.000,00', { exact: false, selector: 'strong' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Cartão de crédito' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('list', { name: 'Bandeiras aceitas' })).toBeTruthy();
  });

  it('mostra nos ciclos o desconto sobre o mensal normal quando os dois estão em promoção (50% e 20%, não 37%)', async () => {
    const ends = '2099-12-01T03:00:00.000Z';
    const promo = {
      ...plan,
      prices: {
        MONTHLY: { value: '119.00', promoValue: '95.20', promoEndsAt: ends },
        YEARLY: { value: '1428.00', promoValue: '714.00', promoEndsAt: ends },
      },
    };
    renderPage(
      '/app/plan/checkout?plan=SMART&cycle=YEARLY',
      (path, body) =>
        path === '/subscription/checkout/preview' && body.cycle === 'YEARLY'
          ? preview({ cycle: 'YEARLY', subtotal: '1428.00', discount: '714.00', value: '714.00' })
          : undefined,
      inApp,
      (path) => (path === '/plans' ? [promo] : undefined),
    );
    const aside = await summary();
    expect(within(aside).getByRole('button', { name: 'Anual −50%' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(within(aside).getByRole('button', { name: 'Mensal −20%' })).toBeTruthy();
    expect(await within(aside).findByText('Desconto promocional')).toBeTruthy();
    expect(within(aside).getByText('R$ 59,50/mês', { exact: false })).toBeTruthy();
  });

  it('paga com o cartão digitado aqui: a contratação não leva o cartão, que vai só para o pagamento da fatura', async () => {
    const post = renderPage(
      '/app/plan/checkout?plan=SMART&cycle=MONTHLY',
      (path) => {
        if (path === '/subscription/checkout')
          return { subscription: pendingSub('CREDIT_CARD'), invoice: firstInvoice, simulated: true };
        if (path === '/subscription/invoices/inv1/card')
          return {
            outcome: 'PAID',
            invoice: { ...firstInvoice, status: 'CONFIRMED', billingType: 'CREDIT_CARD' },
            subscription: { ...pendingSub('CREDIT_CARD'), status: 'ACTIVE' },
          };
        return undefined;
      },
      inApp,
    );
    await summary();
    fillCard();
    fireEvent.click(await payButton());
    expect(await screen.findByRole('heading', { name: 'Pagamento aprovado' })).toBeTruthy();
    const checkout = post.mock.calls.find(([path]) => path === '/subscription/checkout')![1] as Record<
      string,
      unknown
    >;
    expect(checkout).toMatchObject({ planCode: 'SMART', cycle: 'MONTHLY', billingType: 'CREDIT_CARD' });
    expect(JSON.stringify(checkout)).not.toContain('4539656048392220');
    expect(post.mock.calls.find(([path]) => path === '/subscription/invoices/inv1/card')![1]).toEqual({
      card: {
        holderName: 'Maria Titular',
        number: '4539656048392220',
        expiryMonth: '12',
        expiryYear: '2030',
        ccv: '737',
      },
      holder: {
        cpfCnpj: '52998224725',
        email: 'alfa@example.test',
        phone: '45998094531',
        postalCode: '85851000',
        addressNumber: '100',
      },
    });
    expect(screen.queryByLabelText(/Número do cartão/)).toBeNull();
  });

  it('valida o cartão antes de registrar a contratação', async () => {
    const post = renderPage(undefined, undefined, inApp);
    await summary();
    fireEvent.click(await payButton());
    expect(await screen.findByText('Número do cartão inválido.')).toBeTruthy();
    expect(screen.getByText('Informe a validade no formato MM/AA.')).toBeTruthy();
    expect(post.mock.calls.some(([path]) => path === '/subscription/checkout')).toBe(false);
  });

  it('cartão recusado mostra o motivo e a nova tentativa paga a mesma fatura, sem outra contratação', async () => {
    let attempts = 0;
    const post = renderPage(
      undefined,
      (path) => {
        if (path === '/subscription/checkout')
          return { subscription: pendingSub('CREDIT_CARD'), invoice: firstInvoice, simulated: false };
        if (path === '/subscription/invoices/inv1/card') {
          attempts += 1;
          if (attempts === 1)
            throw new ApiError(
              422,
              'CARD_DECLINED',
              'Transação não autorizada. Verifique os dados do cartão de crédito e tente novamente.',
            );
          return {
            outcome: 'PAID',
            invoice: { ...firstInvoice, status: 'CONFIRMED' },
            subscription: { ...pendingSub('CREDIT_CARD'), status: 'ACTIVE' },
          };
        }
        return undefined;
      },
      inApp,
    );
    await summary();
    fillCard('5184019740373151');
    fireEvent.click(await payButton());
    expect(await screen.findByText('Pagamento não aprovado')).toBeTruthy();
    expect(
      screen.getByText(
        'Transação não autorizada. Verifique os dados do cartão de crédito e tente novamente.',
      ),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Número do cartão/), { target: { value: '4539656048392220' } });
    fireEvent.click(await payButton());
    expect(await screen.findByRole('heading', { name: 'Pagamento aprovado' })).toBeTruthy();
    expect(post.mock.calls.filter(([path]) => path === '/subscription/checkout')).toHaveLength(1);
    expect(attempts).toBe(2);
  });

  it('Pix mostra o QR Code e o copia e cola na própria página', async () => {
    const post = renderPage(
      undefined,
      (path) =>
        path === '/subscription/checkout'
          ? { subscription: pendingSub('PIX'), invoice: firstInvoice, simulated: false }
          : undefined,
      inApp,
      (path) =>
        path === '/subscription/invoices/inv1/pix'
          ? {
              payload: '00020101021226860014br.gov.bcb.pix',
              encodedImage: 'iVBORw0KGgo=',
              expirationDate: null,
            }
          : undefined,
    );
    await summary();
    fireEvent.click(screen.getByRole('radio', { name: 'Pix' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Pagar R\$\s100,00 com Pix$/ }));
    expect(await screen.findByRole('img', { name: 'QR Code PIX da fatura' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copiar código' })).toBeTruthy();
    expect(screen.getByText('Aguardando o pagamento')).toBeTruthy();
    expect(post.mock.calls.find(([path]) => path === '/subscription/checkout')![1]).toMatchObject({
      billingType: 'PIX',
    });
  });

  it('sem o cartão no app (API anterior), o cartão segue para a página segura do Asaas', async () => {
    renderPage(undefined, (path) =>
      path === '/subscription/checkout'
        ? { subscription: pendingSub('CREDIT_CARD'), invoice: firstInvoice, simulated: false }
        : undefined,
    );
    await summary();
    expect(screen.getByRole('radio', { name: 'Pix' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'Cartão de crédito' }));
    expect(screen.queryByLabelText(/Número do cartão/)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Continuar para o pagamento' }));
    expect(await screen.findByRole('button', { name: 'Pagar com cartão' })).toBeTruthy();
  });
});

it('aplica sozinho o cupom do convênio ou do link do cadastro quando o checkout não traz cupom', async () => {
  const post = renderPage('/app/plan/checkout?plan=SMART&cycle=MONTHLY', undefined, subscription, (path) =>
    path === '/subscription/suggested-coupon' ? { couponCode: 'PROMO20' } : undefined,
  );
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/subscription/checkout/preview',
      expect.objectContaining({ couponCode: 'PROMO20' }),
    ),
  );
});
