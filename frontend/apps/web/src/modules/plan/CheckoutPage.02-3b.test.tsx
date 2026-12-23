import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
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
    await swap('/app/plan?cycle=MONTHLY', before);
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

const fillCard = () => {
  const field = (label: RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  field(/Número do cartão/, '4539656048392220');
  field(/^Validade/, '1230');
  field(/^CVV/, '737');
  field(/Nome impresso no cartão/, 'Maria Titular');
};

describe('02-3b-03: cartão que não foi aprovado na hora', () => {
  const pay = async (outcome: 'ANALYSIS' | 'PENDING') => {
    const { state } = fakeApi({
      subscription: subscriptionOf('PENDING_PAYMENT', { billingType: 'CREDIT_CARD' }),
      invoices: [invoiceOf()],
    });
    state.post = (path) => {
      if (!path.endsWith('/card')) return undefined;
      if (outcome === 'ANALYSIS') state.invoices = [invoiceOf({ status: 'AWAITING_RISK_ANALYSIS' })];
      return { outcome, invoice: state.invoices[0], subscription: state.subscription };
    };
    const { client } = renderPlan('/app/plan/checkout');
    await screen.findByLabelText(/Número do cartão/);
    fillCard();
    fireEvent.click(await screen.findByRole('button', { name: /^Pagar R\$/ }));
    return { state, client };
  };

  it('reprovado depois da análise: mostra o motivo e deixa pagar de novo', async () => {
    const { state, client } = await pay('ANALYSIS');
    expect(await screen.findByText('Pagamento em análise')).toBeTruthy();
    await pause(100);
    expect(screen.queryByRole('button', { name: /^Pagar R\$/ })).toBeNull();
    state.invoices = [invoiceOf({ failureReason: 'Pagamento reprovado na análise de risco.' })];
    await client.refetchQueries({ queryKey: ['subscription', 'invoices'] });
    expect(await screen.findByText(/Pagamento reprovado na análise de risco\./)).toBeTruthy();
    expect(screen.queryByText('Pagamento em análise')).toBeNull();
    expect(screen.getByRole('button', { name: /^Pagar R\$/ })).toBeTruthy();
  });

  it('sem resposta conclusiva do provedor não é análise: avisa e mantém as formas de pagar', async () => {
    await pay('PENDING');
    expect(await screen.findByText('Confirmando o pagamento')).toBeTruthy();
    expect(screen.queryByText('Pagamento em análise')).toBeNull();
    expect(screen.getByRole('button', { name: /^Pagar R\$/ })).toBeTruthy();
  });
});

describe('02-3b-04: releitura periódica que falha', () => {
  it('mantém o QR Code do Pix na tela', async () => {
    const { state } = fakeApi({ subscription: subscriptionOf('PENDING_PAYMENT'), invoices: [invoiceOf()] });
    const { client } = renderPlan('/app/plan/checkout');
    fireEvent.click(await screen.findByRole('button', { name: /com Pix$/ }));
    await screen.findByRole('button', { name: 'Copiar código' });
    state.failure = new ApiError(502, 'HTTP_ERROR', 'Serviço indisponível.');
    void client.refetchQueries({ queryKey: ['subscription'], exact: true });
    // Queda mais longa que as duas novas tentativas do app (1 s e 2 s).
    await pause(4000);
    expect(client.getQueryState(['subscription'])?.status).toBe('error');
    expect(screen.getByRole('button', { name: 'Copiar código' })).toBeTruthy();
    expect(screen.queryByText('Serviço indisponível.')).toBeNull();
  }, 15_000);
});

describe('02-3b-05: contratação registrada cuja emissão falhou', () => {
  it('relê a assinatura e mostra a contratação, com as saídas dela', async () => {
    const { state } = fakeApi();
    state.post = (path) => {
      if (path !== '/subscription/checkout') return undefined;
      state.subscription = subscriptionOf('PENDING_PAYMENT', { asaasSubscriptionId: null });
      throw new ApiError(502, 'UPSTREAM_ERROR', 'Não foi possível falar com o provedor de pagamentos.');
    };
    renderPlan('/app/plan/checkout?plan=A&cycle=MONTHLY');
    fireEvent.click(await screen.findByRole('radio', { name: 'Pix' }));
    const button = await screen.findByRole('button', { name: /com Pix$/ });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    expect(await screen.findByText('Não foi possível falar com o provedor de pagamentos.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Desistir da contratação' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Gerar fatura novamente' })).toBeTruthy();
  });
});

describe('fatura da contratação cancelada no checkout da próxima', () => {
  const REFUSED = 'Pagamento reprovado na análise de risco.';
  const planB = { id: 'B', code: 'B', name: 'PlanoB' };
  /** Troca o plano A, com pagamento recusado, pelo B, com a leitura das faturas demorando `invoicesDelay`. */
  const swapRefused = async (invoicesDelay: number) => {
    await import('./CheckoutPage');
    const { state } = fakeApi({
      subscription: subscriptionOf('PENDING_PAYMENT'),
      invoices: [invoiceOf({ failureReason: REFUSED })],
    });
    state.del = () => {
      state.subscription = subscriptionOf('TRIAL', { billingType: 'PIX' });
      state.invoices = [invoiceOf({ status: 'CANCELED' })];
      state.invoicesDelay = invoicesDelay;
      return state.subscription;
    };
    renderPlan('/app/plan?cycle=MONTHLY');
    await screen.findByRole('table');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Trocar para este plano' })).at(-1)!);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar e escolher outro' }));
    await summary();
    return state;
  };
  const payWithPix = async () => {
    const button = await screen.findByRole('button', { name: /200,00 com Pix$/ });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
  };

  it.each([0, 300, 1500])(
    'não mostra a recusa antiga e deixa gerar a fatura quando a emissão falha (leitura em %i ms)',
    async (ms) => {
      const state = await swapRefused(ms);
      expect(screen.queryByText('Pagamento não aprovado')).toBeNull();
      state.post = (path) => {
        if (path !== '/subscription/checkout') return undefined;
        state.subscription = subscriptionOf('PENDING_PAYMENT', { asaasSubscriptionId: null, plan: planB });
        throw new ApiError(502, 'UPSTREAM_ERROR', 'Não foi possível falar com o provedor de pagamentos.');
      };
      await payWithPix();
      expect(
        await screen.findByRole('button', { name: 'Gerar fatura novamente' }, { timeout: ms + 2000 }),
      ).toBeTruthy();
      expect(screen.queryByText('Pagamento não aprovado')).toBeNull();
    },
    15_000,
  );

  it('contratação aceita sem fatura na resposta: deixa verificar', async () => {
    const state = await swapRefused(800);
    state.post = (path) => {
      if (path !== '/subscription/checkout') return undefined;
      state.subscription = subscriptionOf('PENDING_PAYMENT', { plan: planB });
      return { subscription: state.subscription, invoice: null, simulated: false };
    };
    await payWithPix();
    expect(await screen.findByRole('button', { name: 'Verificar fatura' }, { timeout: 3000 })).toBeTruthy();
  }, 15_000);

  it('desistir em Plano: a fatura cancelada não continua à venda enquanto a lista é relida', async () => {
    const { state } = fakeApi({ subscription: subscriptionOf('PENDING_PAYMENT'), invoices: [invoiceOf()] });
    state.del = () => {
      state.invoices = [invoiceOf({ status: 'CANCELED' })];
      state.invoicesDelay = 1500;
      return (state.subscription = subscriptionOf('TRIAL'));
    };
    renderPlan('/app/plan');
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('button', { name: /Pagar/ })).toBeTruthy();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Desistir da contratação' }))[0]);
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Desistir da contratação' }),
    );
    await screen.findByText('Contratação cancelada.');
    expect(within(screen.getByRole('table')).queryByRole('button', { name: /Pagar/ })).toBeNull();
  });

  it('cancelada em outra aba: a lista que ficou na memória não vale para a nova', async () => {
    const { state } = fakeApi({ invoicesDelay: 300 });
    state.post = (path) => {
      if (path !== '/subscription/checkout') return undefined;
      state.subscription = subscriptionOf('PENDING_PAYMENT', { asaasSubscriptionId: null, plan: planB });
      throw new ApiError(502, 'UPSTREAM_ERROR', 'Não foi possível falar com o provedor de pagamentos.');
    };
    const { client } = renderPlan('/app/plan/checkout?plan=B&cycle=MONTHLY');
    client.setQueryData(['subscription', 'invoices'], [invoiceOf({ failureReason: REFUSED })]);
    fireEvent.click(await screen.findByRole('radio', { name: 'Pix' }));
    expect(screen.queryByText('Pagamento não aprovado')).toBeNull();
    await payWithPix();
    expect(await screen.findByRole('button', { name: 'Desistir da contratação' })).toBeTruthy();
    expect(screen.queryByText('Pagamento não aprovado')).toBeNull();
    expect(
      await screen.findByRole('button', { name: 'Gerar fatura novamente' }, { timeout: 2000 }),
    ).toBeTruthy();
  }, 15_000);
});

describe('contratação do mesmo plano registrada por outra pessoa', () => {
  it('o resumo passa a mostrar o período, os valores e os dados de cobrança dela', async () => {
    const { state } = fakeApi();
    state.post = (path) => {
      if (path !== '/subscription/checkout') return undefined;
      const mine = subscriptionOf('PENDING_PAYMENT');
      state.subscription = {
        ...mine,
        billingCustomer: { ...mine.billingCustomer, name: 'Sociedade Beta', email: 'beta@example.test' },
      };
      state.invoices = [invoiceOf()];
      throw new ApiError(409, 'CHECKOUT_PENDING', 'Há uma contratação aguardando pagamento.');
    };
    renderPlan('/app/plan/checkout?plan=A&cycle=YEARLY');
    const aside = await summary();
    expect(await within(aside).findByText('Plano PlanoA anual')).toBeTruthy();
    fireEvent.click(await screen.findByRole('radio', { name: 'Pix' }));
    const button = await screen.findByRole('button', { name: /com Pix$/ });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    expect(await screen.findByRole('button', { name: 'Desistir da contratação' })).toBeTruthy();
    expect(within(aside).getByText('Plano PlanoA mensal')).toBeTruthy();
    expect(within(aside).getByText(/por mês a partir de 10\/02\/2027/)).toBeTruthy();
    expect(within(aside).queryByText(/Equivale a|Economia em relação ao mensal/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Planos' }).getAttribute('href')).toBe('/app/plan?cycle=MONTHLY');
    expect(screen.getByText('Sociedade Beta')).toBeTruthy();
    expect(screen.getByText('beta@example.test')).toBeTruthy();
  });
});

describe('02-3b-14: gerar a fatura de novo', () => {
  const start = async (sent: boolean) => {
    const { state, post } = fakeApi({
      subscription: subscriptionOf('PENDING_PAYMENT', { asaasSubscriptionId: null }),
    });
    state.post = (path) => {
      if (path !== '/subscription/checkout') return undefined;
      state.subscription = subscriptionOf('PENDING_PAYMENT');
      if (sent) state.invoices = [invoiceOf()];
      return { subscription: state.subscription, invoice: state.invoices[0] ?? null, simulated: false };
    };
    renderPlan('/app/plan/checkout');
    fireEvent.click(await screen.findByRole('button', { name: 'Gerar fatura novamente' }));
    return { state, post };
  };

  it('só diz que a fatura foi gerada quando ela voltou', async () => {
    await start(true);
    expect(await screen.findByText('Fatura gerada.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Fatura não gerada')).toBeNull());
  });

  it('sem fatura na resposta, avisa e deixa verificar de novo', async () => {
    const { state, post } = await start(false);
    expect(await screen.findByText(/A fatura ainda está sendo preparada/)).toBeTruthy();
    expect(screen.queryByText('Fatura gerada.')).toBeNull();
    const check = await screen.findByRole('button', { name: 'Verificar fatura' });
    state.post = (path) => {
      if (path !== '/subscription/checkout') return undefined;
      state.invoices = [invoiceOf()];
      return { subscription: state.subscription, invoice: state.invoices[0], simulated: false };
    };
    fireEvent.click(check);
    await waitFor(() => expect(screen.queryByText('Fatura em preparação')).toBeNull());
    expect(post.mock.calls.filter(([path]) => path === '/subscription/checkout')).toHaveLength(2);
    expect((screen.getByRole('button', { name: /com Pix$/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('02-3b-17: cupom sugerido que a API recusa', () => {
  const refuse = (path: string, body: Record<string, unknown>) => {
    if (path === '/subscription/checkout/preview' && body.couponCode)
      throw new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'couponCode', message: 'Este cupom já foi usado por este escritório.' }],
      });
    return undefined;
  };

  /** A prévia já recusou a sugestão e a cotação sem cupom veio em seguida. */
  const suggestionRefused = (post: ReturnType<typeof fakeApi>['post']) =>
    waitFor(() => {
      const codes = post.mock.calls.map(([, body]) => (body as { couponCode?: string | null }).couponCode);
      expect(codes).toContain('BEMVINDO');
      expect(codes.at(-1)).toBeNull();
    });

  it('não acusa erro de um cupom que a pessoa não digitou', async () => {
    const { post } = fakeApi({ suggestedCoupon: 'BEMVINDO', post: refuse });
    renderPlan('/app/plan/checkout?plan=A&cycle=MONTHLY');
    const aside = await summary();
    await suggestionRefused(post);
    expect(await within(aside).findByRole('button', { name: 'Tem um cupom de desconto?' })).toBeTruthy();
    expect(within(aside).queryByText('Este cupom já foi usado por este escritório.')).toBeNull();
    expect(await within(aside).findByText('R$ 100,00', { exact: false, selector: 'strong' })).toBeTruthy();
  });

  it('já aplicado no resumo, mostra o motivo quando deixa de valer no outro período', async () => {
    const reason = 'Este cupom não vale para o ciclo escolhido.';
    fakeApi({
      suggestedCoupon: 'BEMVINDO',
      post: (path, body) => {
        if (path !== '/subscription/checkout/preview' || !body.couponCode) return undefined;
        if (body.cycle === 'YEARLY')
          throw new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
            fieldErrors: [{ path: 'couponCode', message: reason }],
          });
        return {
          planCode: 'A',
          planName: 'PlanoA',
          cycle: 'MONTHLY',
          subtotal: '100.00',
          discount: '50.00',
          value: '50.00',
          dueDate: '2027-01-10',
          mode: 'PRODUCTION',
          quoteToken: 'b'.repeat(64),
          coupon: { code: 'BEMVINDO', discount: '50.00' },
        };
      },
    });
    renderPlan('/app/plan/checkout?plan=A&cycle=MONTHLY');
    const aside = await summary();
    expect(await within(aside).findByText('Cupom BEMVINDO')).toBeTruthy();
    fireEvent.click(within(aside).getByRole('button', { name: /^Anual/ }));
    expect(await within(aside).findByText(reason)).toBeTruthy();
    fireEvent.click(within(aside).getByRole('button', { name: /^Mensal/ }));
    expect(await within(aside).findByText('Cupom BEMVINDO')).toBeTruthy();
    expect(within(aside).queryByText(reason)).toBeNull();
  });

  it('digitado pela própria pessoa, o mesmo cupom mostra o motivo', async () => {
    const { post } = fakeApi({ suggestedCoupon: 'BEMVINDO', post: refuse });
    renderPlan('/app/plan/checkout?plan=A&cycle=MONTHLY');
    const aside = await summary();
    await suggestionRefused(post);
    fireEvent.click(await within(aside).findByRole('button', { name: 'Tem um cupom de desconto?' }));
    fireEvent.change(within(aside).getByRole('textbox', { name: 'Cupom de desconto' }), {
      target: { value: 'bemvindo' },
    });
    fireEvent.click(within(aside).getByRole('button', { name: 'Aplicar' }));
    expect(await within(aside).findByText('Este cupom já foi usado por este escritório.')).toBeTruthy();
  });
});

describe('264.a, 264.e e 02-3b-10: o que acontece com o acesso até o pagamento', () => {
  it('não promete que o teste se estende até a confirmação', async () => {
    fakeApi();
    renderPlan('/app/plan/checkout?plan=A&cycle=MONTHLY');
    const aside = await summary();
    expect(within(aside).queryByText(/continua valendo até a confirmação/)).toBeNull();
    expect(within(aside).getByText(/Seu período de teste vale até 10\/01\/2099/)).toBeTruthy();
  });

  it('com o teste já vencido, não fala em teste valendo', async () => {
    fakeApi({ tenant: { readOnly: true, trialEndsAt: '2026-12-01T15:30:00.000Z', trialDaysLeft: 0 } });
    renderPlan('/app/plan/checkout?plan=A&cycle=MONTHLY');
    expect(within(await summary()).queryByText(/período de teste/)).toBeNull();
  });

  it('saindo de um plano ativo, avisa que a equipe e o portal ficam sem acesso', async () => {
    fakeApi({
      tenant: { status: 'ACTIVE' },
      subscription: subscriptionOf('ACTIVE', { asaasSubscriptionId: null }),
    });
    renderPlan('/app/plan/checkout?plan=B&cycle=MONTHLY');
    expect(await screen.findByText(/a equipe e os clientes do portal ficam sem acesso/)).toBeTruthy();
  });
});
