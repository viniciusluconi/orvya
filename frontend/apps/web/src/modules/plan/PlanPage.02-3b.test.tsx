import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanChangePreview } from '@orvya/shared';
import { ApiError } from '@/lib/api';
import { PlanChangeSummary } from './components/PlanChangeSummary';
import { fakeApi, invoiceOf, pause, renderPlan, subscriptionOf } from './planTestKit';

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

describe('02-3b-04: releitura que falha', () => {
  it('mantém a assinatura, as faturas e as ações já carregadas', async () => {
    const { state } = fakeApi({ subscription: subscriptionOf('ACTIVE'), invoices: [invoiceOf()] });
    const { client } = renderPlan('/app/plan');
    await card();
    await screen.findByText('Assinatura');
    state.failure = new ApiError(403, 'FORBIDDEN', 'Falha na releitura.');
    await client.refetchQueries({ queryKey: ['subscription'] });
    await pause(50);
    expect(client.getQueryState(['subscription'])?.status).toBe('error');
    expect(screen.getByText('Sua assinatura')).toBeTruthy();
    expect(screen.getByText('Assinatura')).toBeTruthy();
    expect(screen.queryByText('Assinatura indisponível')).toBeNull();
    expect(screen.queryByText('Falha na releitura.')).toBeNull();
  });
});

describe('02-3b-05: mudança de plano que falha no provedor', () => {
  it('relê a assinatura e as faturas: a diferença já pode ter sido registrada', async () => {
    const { state } = fakeApi({ subscription: subscriptionOf('ACTIVE') });
    state.post = (path) => {
      if (path === '/subscription/change-plan/preview')
        return {
          when: 'IMMEDIATE',
          effectiveAt: '2026-12-23',
          renewalAt: null,
          prorationAmount: '50.00',
          quoteToken: 'q'.repeat(64),
          current: { planName: 'PlanoA', price: '100.00', cycle: 'MONTHLY' },
          next: { planName: 'PlanoB', price: '200.00', cycle: 'MONTHLY' },
          excess: [],
        };
      state.invoices = [
        invoiceOf({ kind: 'PRORATION', description: 'Diferença do período', value: '50.00' }),
      ];
      throw new ApiError(502, 'UPSTREAM_ERROR', 'Provedor indisponível.');
    };
    renderPlan('/app/plan?cycle=MONTHLY');
    fireEvent.click(await screen.findByRole('button', { name: /PlanoB$/ }));
    const confirm = await screen.findByRole('button', { name: 'Confirmar mudança' });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);
    expect(await screen.findByText('Provedor indisponível.')).toBeTruthy();
    expect(await screen.findByText('Diferença do período')).toBeTruthy();
  });
});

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

describe('264.d e 02-3b-18: o que a janela de cancelamento promete', () => {
  const open = async (label: string) => {
    fireEvent.click(await screen.findByRole('button', { name: label }));
    return screen.findByRole('dialog', { name: `${label}?` });
  };

  it('com período pago pela frente, diz quando o acesso termina e que dá para voltar atrás', async () => {
    fakeApi({ subscription: subscriptionOf('ACTIVE', { currentPeriodEnd: '2099-01-23T00:00:00.000Z' }) });
    renderPlan('/app/plan');
    const dialog = await open('Cancelar assinatura');
    expect(within(dialog).getByText(/termina no começo do dia 23\/01\/2099/)).toBeTruthy();
    expect(within(dialog).getByText(/a equipe e os clientes do portal perdem o acesso/)).toBeTruthy();
    expect(within(dialog).getByText(/reativar antes disso/)).toBeTruthy();
  });

  it('em atraso, com o período já terminado, avisa que encerra na hora e sem volta', async () => {
    fakeApi({
      subscription: subscriptionOf('PAST_DUE', { currentPeriodEnd: '2026-12-01T00:00:00.000Z' }),
      invoices: [invoiceOf({ status: 'OVERDUE', dueDate: '2026-12-01T00:00:00.000Z' })],
    });
    renderPlan('/app/plan');
    const dialog = await open('Cancelar assinatura');
    expect(within(dialog).queryByText(/continua normal|reativar antes/)).toBeNull();
    expect(within(dialog).getByText(/a assinatura é encerrada agora/)).toBeTruthy();
    expect(within(dialog).getByText(/Não dá para desfazer/)).toBeTruthy();
    expect(within(dialog).getByText(/Faturas já vencidas continuam em aberto/)).toBeTruthy();
  });

  it('teste em andamento: fala em teste, com o dia e a hora em que termina', async () => {
    me.tenant = { status: 'TRIAL', trialDaysLeft: 5, readOnly: false };
    fakeApi({ subscription: subscriptionOf('TRIAL') });
    renderPlan('/app/plan');
    const dialog = await open('Cancelar teste');
    expect(within(dialog).getByText(/termina em 10\/01\/2099, às 12:30/)).toBeTruthy();
    expect(within(dialog).queryByText(/assinatura/i)).toBeNull();
  });

  it('teste vencido: avisa que encerra na hora', async () => {
    me.tenant = { status: 'TRIAL', trialDaysLeft: 0, readOnly: true };
    fakeApi({
      subscription: subscriptionOf('TRIAL'),
      tenant: { trialEndsAt: '2026-12-20T15:30:00.000Z', readOnly: true, trialDaysLeft: 0 },
    });
    renderPlan('/app/plan');
    const dialog = await open('Cancelar teste');
    expect(within(dialog).queryByText(/continua normal|reativar antes/)).toBeNull();
    expect(within(dialog).getByText(/o teste é encerrado agora/)).toBeTruthy();
  });

  it('cancelamento agendado: o acesso termina no começo do dia mostrado', async () => {
    fakeApi({
      subscription: subscriptionOf('ACTIVE', {
        cancelAt: '2099-01-23T00:00:00.000Z',
        currentPeriodEnd: '2099-01-23T00:00:00.000Z',
      }),
    });
    renderPlan('/app/plan');
    const box = await card();
    expect(within(box).getByText(/O acesso termina no começo do dia 23\/01\/2099/)).toBeTruthy();
    expect(within(box).getByText('Acesso termina em')).toBeTruthy();
  });
});

it('264.e: teste vencido diz que a equipe e o portal também ficam sem acesso', async () => {
  me.tenant = { status: 'TRIAL', trialDaysLeft: 0, readOnly: true };
  fakeApi({ subscription: subscriptionOf('TRIAL') });
  renderPlan('/app/plan');
  expect(await screen.findByText(/a equipe e os clientes do portal estão sem acesso/)).toBeTruthy();
});

it('02-3b-11: assinatura suspensa por atraso também pode ser cancelada aqui', async () => {
  const { state, post } = fakeApi({
    subscription: subscriptionOf('SUSPENDED', { currentPeriodEnd: '2026-11-01T00:00:00.000Z' }),
    tenant: { status: 'SUSPENDED', readOnly: true, suspendedReason: 'DELINQUENCY' },
  });
  state.post = (path) =>
    path === '/subscription/cancel' ? { status: 'CANCELED', cancelAt: null } : undefined;
  renderPlan('/app/plan');
  fireEvent.click(await screen.findByRole('button', { name: 'Cancelar assinatura' }));
  const dialog = await screen.findByRole('dialog', { name: 'Cancelar assinatura?' });
  expect(within(dialog).getByText(/a assinatura é encerrada agora/)).toBeTruthy();
  expect(post.mock.calls.some(([path]) => path === '/subscription/cancel')).toBe(false);
});

describe('02-3b-15: busca de faturas', () => {
  it.each(['1.428,00', 'R$ 1.428,00', '1428', '10/01/2027', 'em aberto', 'pix', 'anual'])(
    'acha a fatura por "%s", como aparece na tela',
    async (term) => {
      fakeApi({
        subscription: subscriptionOf('ACTIVE'),
        invoices: [
          invoiceOf({ description: 'Plano ANUAL', value: '1428.00' }),
          invoiceOf({
            id: 'inv2',
            description: 'Outra fatura',
            value: '77.00',
            billingType: 'BOLETO',
            status: 'OVERDUE',
            dueDate: '2026-11-05T00:00:00.000Z',
          }),
        ],
      });
      renderPlan('/app/plan');
      await screen.findByText('Plano ANUAL');
      fireEvent.change(screen.getByLabelText('Buscar faturas'), { target: { value: term } });
      await waitFor(() => expect(screen.queryByText('Outra fatura')).toBeNull());
      expect(screen.getByText('Plano ANUAL')).toBeTruthy();
    },
  );
});

describe('02-3b-16: selo do plano atual', () => {
  it('não aparece no plano que ainda falta pagar', async () => {
    fakeApi({ subscription: subscriptionOf('PENDING_PAYMENT'), invoices: [invoiceOf()] });
    renderPlan('/app/plan?cycle=MONTHLY');
    await screen.findByText('Falta concluir o pagamento');
    expect(await screen.findByRole('link', { name: 'Concluir pagamento' })).toBeTruthy();
    expect(screen.queryByText('Plano atual')).toBeNull();
  });

  it('continua no plano contratado', async () => {
    fakeApi({ subscription: subscriptionOf('ACTIVE') });
    renderPlan('/app/plan?cycle=MONTHLY');
    expect(await screen.findByText('Plano atual')).toBeTruthy();
  });
});

describe('02-3b-23: concordância', () => {
  it('uma unidade fica no singular', async () => {
    me.tenant = { status: 'TRIAL', trialDaysLeft: 1, readOnly: false };
    me.plan = {
      limits: { monitoredLawsuits: 10 },
      usage: { monitoredLawsuits: 9, suspendedMonitorings: 1 },
    };
    fakeApi({ subscription: subscriptionOf('ACTIVE') });
    renderPlan('/app/plan');
    const box = await card();
    expect(
      within(box).getByText(/9 de 10 processos monitorados · 1 suspenso · 1 vaga disponível/),
    ).toBeTruthy();
    expect(screen.getByText(/^Resta 1 dia de teste\./)).toBeTruthy();
    expect(await screen.findByText('2 incluídos. Até 5 por escritório.')).toBeTruthy();
    expect(screen.getAllByText('Processos cadastrados ilimitados')).toHaveLength(2);
  });

  it('resumo da mudança de plano com um monitoramento a mais', () => {
    const plan = { planCode: 'A', planName: 'PlanoA', price: '1.00', cycle: 'MONTHLY' };
    render(
      <PlanChangeSummary
        quote={
          {
            when: 'IMMEDIATE',
            effectiveAt: '2026-12-23',
            renewalAt: null,
            prorationAmount: '0.00',
            current: plan,
            next: plan,
            excess: [{ key: 'monitoredLawsuits', label: 'Processos monitorados', used: 11, max: 10 }],
          } as unknown as PlanChangePreview
        }
      />,
    );
    expect(screen.getByText(/1 monitoramento ficará suspenso: o mais recente/)).toBeTruthy();
  });
});

describe('02-3b-24: aviso de cobrança simulada', () => {
  it('depende do ambiente, não do endereço', async () => {
    fakeApi({ subscription: subscriptionOf('ACTIVE') });
    renderPlan('/app/plan?simulada=1');
    await card();
    expect(screen.queryByText('Ambiente de demonstração')).toBeNull();
  });

  it('no ambiente simulado, não traz instrução interna', async () => {
    fakeApi({ mode: 'SIMULATED', subscription: subscriptionOf('ACTIVE') });
    renderPlan('/app/plan');
    expect(await screen.findByText('Ambiente de demonstração')).toBeTruthy();
    expect(screen.queryByText(/Super Admin/)).toBeNull();
  });
});

it('renovação paga adiantada não aparece como o período atual', async () => {
  fakeApi({
    subscription: subscriptionOf('ACTIVE', {
      currentPeriodStart: '2099-01-23T00:00:00.000Z',
      currentPeriodEnd: '2099-02-23T00:00:00.000Z',
    }),
  });
  renderPlan('/app/plan');
  expect(within(await card()).getByText('Período já pago: 23/01/2099 a 23/02/2099')).toBeTruthy();
});
