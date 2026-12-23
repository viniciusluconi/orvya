import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { Invoice } from '../billing/shared';
import InvoiceDetailPage from './InvoiceDetailPage';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: {
      id: 'operator',
      platformRole: 'SUPER_ADMIN',
      platformAreas: ['BILLING'],
      isPrimarySuperAdmin: false,
    },
    memberships: [],
  }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const invoice = (over: Partial<Invoice> = {}): Invoice => ({
  id: 'inv_1',
  tenant: { id: 't1', name: 'Escritório Cobrança' },
  subscriptionId: 's1',
  kind: 'MANUAL',
  description: 'Implantação',
  value: '219.00',
  netValue: null,
  refundedValue: '0.00',
  dueDate: '2026-11-20T00:00:00.000Z',
  status: 'PENDING',
  billingType: 'PIX',
  paidAt: null,
  asaasPaymentId: 'pay_1',
  invoiceUrl: null,
  bankSlipUrl: null,
  identificationField: null,
  canceledAt: null,
  createdAt: '2026-11-10T12:00:00.000Z',
  simulated: false,
  issuanceStatus: 'ISSUED',
  ...over,
});

function open(inv: Invoice) {
  const detail = { invoice: inv, subscription: null, timeline: [], mode: 'SANDBOX' };
  const get = vi
    .spyOn(api, 'get')
    .mockImplementation(async (path: string) =>
      path.endsWith('/resend-preview')
        ? { recipients: ['dono@teste.local'], environment: 'SANDBOX' }
        : detail,
    );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <MemoryRouter initialEntries={['/superadmin/billing/invoices/inv_1']}>
      <QueryClientProvider client={client}>
        <FeedbackProvider>
          <Routes>
            <Route path="/superadmin/billing/invoices/:id" element={<InvoiceDetailPage />} />
          </Routes>
        </FeedbackProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { get, client };
}

it('mostra o valor recebido em dinheiro quando ele difere do valor da fatura', async () => {
  open(invoice({ status: 'RECEIVED_IN_CASH', receivedValue: '100.00' }));
  const label = await screen.findByText('Recebido em dinheiro');
  expect(label.parentElement?.textContent).toMatch(/R\$\s100,00/);
});

it('mantém a fatura e a ação aberta na tela quando uma releitura falha', async () => {
  const { get, client } = open(invoice());
  fireEvent.click(await screen.findByRole('button', { name: 'Cancelar cobrança' }));
  const dialog = await screen.findByRole('dialog', { name: /Cancelar cobrança/ });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Motivo' }), {
    target: { value: 'Emitida por engano' },
  });
  get.mockRejectedValue(new Error('sem rede'));
  await client.refetchQueries({ queryKey: ['sa', 'invoice', 'inv_1'], exact: true });
  await waitFor(() => expect(client.getQueryState(['sa', 'invoice', 'inv_1'])?.status).toBe('error'));
  expect((screen.getByRole('textbox', { name: 'Motivo' }) as HTMLTextAreaElement).value).toBe(
    'Emitida por engano',
  );
});

it('permite cancelar a cobrança que nunca foi emitida', async () => {
  open(invoice({ asaasPaymentId: null, issuanceStatus: 'VERIFYING' }));
  await screen.findByRole('button', { name: 'Verificar emissão' });
  expect(screen.getByRole('button', { name: 'Cancelar cobrança' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Alterar vencimento' })).toBeNull();
});

it('só promete a linha digitável quando a fatura aceita boleto', async () => {
  open(invoice({ billingType: 'BOLETO' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Reenviar link' }));
  expect(await screen.findByText(/link da fatura e a linha digitável do boleto/)).toBeTruthy();
  cleanup();
  open(invoice({ billingType: 'PIX' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Reenviar link' }));
  const texto = await screen.findByText(/Enviaremos um e-mail/);
  expect(texto.textContent).not.toContain('linha digitável');
});
