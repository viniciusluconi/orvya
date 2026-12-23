import { describe, expect, it } from 'vitest';
import { canSimulate, canSimulateRefund, invoiceMenu } from './InvoiceActions';
import type { Invoice } from './shared';

const invoice = (over: Partial<Invoice> = {}): Invoice => ({
  id: 'inv_1',
  tenant: { id: 't1', name: 'Escritório Cobrança' },
  subscriptionId: 's1',
  kind: 'SUBSCRIPTION',
  description: 'Orvya — Plano Profissional (mensal)',
  value: '219.00',
  netValue: null,
  refundedValue: null,
  dueDate: '2026-11-20',
  status: 'RECEIVED',
  billingType: 'PIX',
  paidAt: '2026-11-16',
  asaasPaymentId: 'pay_1',
  invoiceUrl: null,
  bankSlipUrl: null,
  identificationField: null,
  canceledAt: null,
  createdAt: '2026-11-10T12:00:00.000Z',
  simulated: false,
  ...over,
});

/** Rótulos visíveis no menu ⋮ da fatura. */
const labels = (inv: Invoice, mode: string) =>
  invoiceMenu(inv, () => undefined, { canBilling: true, mode })
    .filter((item) => !item.hidden && typeof item.label === 'string')
    .map((item) => item.label);

describe('simulações da fatura no Super Admin', () => {
  it('no Sandbox do Asaas oferece pagamento e vencimento, mas não estorno (o Sandbox não simula estorno)', () => {
    const paid = invoice({ status: 'RECEIVED' });
    expect(canSimulate(paid, 'SANDBOX')).toBe(true);
    expect(canSimulateRefund(paid, 'SANDBOX')).toBe(false);
    expect(labels(paid, 'SANDBOX')).not.toContain('Simular estorno');
    expect(labels(paid, 'SANDBOX')).toContain('Estornar');
    expect(labels(invoice({ status: 'PENDING', paidAt: null }), 'SANDBOX')).toEqual(
      expect.arrayContaining(['Simular pagamento', 'Simular vencimento']),
    );
  });

  it('no modo simulado do Orvya oferece o estorno da fatura simulada paga', () => {
    const paid = invoice({ status: 'CONFIRMED', simulated: true, asaasPaymentId: 'sim_pay_1' });
    expect(canSimulateRefund(paid, 'SIMULATED')).toBe(true);
    expect(labels(paid, 'SIMULATED')).toContain('Simular estorno');
    expect(
      labels(invoice({ status: 'PENDING', simulated: true, asaasPaymentId: 'sim_pay_1' }), 'SIMULATED'),
    ).not.toContain('Simular estorno');
  });

  it('não simula em fatura de outro ambiente nem em produção', () => {
    expect(labels(invoice({ simulated: true, asaasPaymentId: 'sim_pay_1' }), 'SANDBOX')).not.toContain(
      'Simular estorno',
    );
    expect(labels(invoice({ status: 'PENDING', paidAt: null }), 'PRODUCTION')).not.toContain(
      'Simular pagamento',
    );
    expect(labels(invoice({ status: 'PENDING', paidAt: null }), 'SIMULATED')).not.toContain(
      'Simular pagamento',
    );
  });
});

describe('cancelamento da cobrança', () => {
  it('vale também para a que nunca chegou ao provedor, e não para a paga ou cancelada', () => {
    const cancel = (over: Partial<Invoice>) =>
      labels(invoice({ paidAt: null, ...over }), 'PRODUCTION').includes('Cancelar cobrança');
    expect(cancel({ status: 'PENDING' })).toBe(true);
    expect(cancel({ status: 'PENDING', asaasPaymentId: null, issuanceStatus: 'VERIFYING' })).toBe(true);
    expect(cancel({ status: 'RECEIVED' })).toBe(false);
    expect(cancel({ status: 'CANCELED', asaasPaymentId: null })).toBe(false);
  });
});
