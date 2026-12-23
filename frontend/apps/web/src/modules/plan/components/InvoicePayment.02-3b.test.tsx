import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { fakeApi, invoiceOf, pause, renderPlan, subscriptionOf } from '../planTestKit';
import type { PlanInvoice } from '../shared';
import { PixModal } from './InvoicePayment';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({ user: { id: 'u1', name: 'Maria', phone: null }, tenant: null, plan: null }),
  usePerms: () => ({ can: () => true }),
  useRefreshMe: () => vi.fn(),
}));
vi.mock('../../admin/AdminTabs', () => ({ AdminTabs: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Abre "Pagar fatura" da assinatura ativa, na forma do plano. */
async function openPayment(billingType: string, invoice: Partial<PlanInvoice> = {}) {
  const fake = fakeApi({
    subscription: subscriptionOf('ACTIVE', { billingType }),
    invoices: [invoiceOf(invoice)],
  });
  const { client } = renderPlan('/app/plan');
  fireEvent.click((await screen.findAllByRole('button', { name: 'Pagar fatura' }))[0]);
  return { ...fake, client, dialog: await screen.findByRole('dialog', { name: 'Pagar fatura' }) };
}

function submitCard(dialog: HTMLElement) {
  for (const [label, value] of [
    [/Número do cartão/, '4539656048392220'],
    [/^Validade/, '1230'],
    [/^CVV/, '737'],
    [/Nome impresso no cartão/, 'Maria Titular'],
  ] as const)
    fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
  fireEvent.click(within(dialog).getByRole('button', { name: /^Pagar R\$/ }));
}

it('02-3b-07: durante o pagamento com cartão, a janela não troca de forma nem fecha, e a recusa aparece', async () => {
  const { state, dialog } = await openPayment('CREDIT_CARD');
  let decline!: () => void;
  state.post = (path) =>
    path.endsWith('/card')
      ? new Promise((_, reject) => {
          decline = () => reject(new ApiError(422, 'CARD_DECLINED', 'Transação não autorizada.'));
        })
      : undefined;
  submitCard(dialog);
  await pause(100);
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Pix' }));
  for (const button of within(dialog).getAllByRole('button', { name: 'Fechar' })) fireEvent.click(button);
  await pause(100);
  expect(screen.getByRole('dialog', { name: 'Pagar fatura' })).toBeTruthy();
  expect(within(dialog).queryByLabelText(/Código PIX/)).toBeNull();
  decline();
  expect(await within(dialog).findByText('Transação não autorizada.')).toBeTruthy();
  const pix = within(dialog).getByRole('radio', { name: 'Pix' }) as HTMLButtonElement;
  await waitFor(() => expect(pix.disabled).toBe(false));
  fireEvent.click(pix);
  expect(await within(dialog).findByLabelText(/Código PIX/)).toBeTruthy();
});

it('02-3b-07: a fatura baixada antes da resposta do cartão não deixa a janela presa', async () => {
  const { state, dialog, client } = await openPayment('CREDIT_CARD');
  let approve!: () => void;
  const settled = invoiceOf({ status: 'CONFIRMED', billingType: 'CREDIT_CARD' });
  state.post = (path) =>
    path.endsWith('/card')
      ? new Promise((resolve) => {
          approve = () => resolve({ outcome: 'PAID', invoice: settled, subscription: state.subscription });
        })
      : undefined;
  submitCard(dialog);
  await pause(100);
  state.invoices = [settled];
  await client.refetchQueries({ queryKey: ['subscription', 'invoices'] });
  await pause(100);
  approve();
  expect(await within(dialog).findByText('Pagamento aprovado')).toBeTruthy();
  await pause(100);
  fireEvent.click(within(dialog).getAllByRole('button', { name: 'Fechar' })[0]);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pagar fatura' })).toBeNull());
});

it('02-3b-03: o motivo da emissão de uma fatura avulsa não vira recusa de pagamento', async () => {
  const { dialog } = await openPayment('CREDIT_CARD', {
    kind: 'MANUAL',
    invoiceUrl: null,
    failureReason: 'Emissão em verificação. Aguarde a confirmação do provedor.',
  });
  expect(within(dialog).getByLabelText(/Número do cartão/)).toBeTruthy();
  expect(within(dialog).queryByText('Pagamento não aprovado')).toBeNull();
});

it('02-3b-22: boleto de um plano já ativo não promete ativar o plano', async () => {
  const { dialog } = await openPayment('BOLETO');
  expect(await within(dialog).findByText(/compensação do boleto pode levar até 3 dias úteis/)).toBeTruthy();
  expect(within(dialog).queryByText(/plano é ativado/)).toBeNull();
  expect(within(dialog).getByText(/a fatura é baixada automaticamente em seguida/)).toBeTruthy();
});

it('02-3b-22: o Pix aberto no Super Admin não promete confirmação automática', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    payload: 'PIXCODE',
    encodedImage: null,
    expirationDate: null,
  } as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FeedbackProvider>
        <PixModal invoiceId="inv1" scope="platform" onClose={vi.fn()} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByLabelText(/Código PIX/)).toBeTruthy();
  expect(screen.queryByText('A confirmação aparece aqui automaticamente.')).toBeNull();
  expect(screen.getByText(/A situação da fatura muda quando o provedor confirmar o pagamento/)).toBeTruthy();
});
