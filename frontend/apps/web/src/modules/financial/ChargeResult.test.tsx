import { FeedbackProvider } from '@orvya/ui';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { ChargeResult } from './api';
import { ChargeResultModal } from './ChargeResult';

const charge = (patch: Partial<ChargeResult> & { chargeDueDate?: string }): ChargeResult => ({
  status: 'PENDING',
  invoiceUrl: 'https://provedor.exemplo.com/i/1',
  bankSlipUrl: 'https://provedor.exemplo.com/b/1',
  identificationField: '00190000090312345678901234567890100000000150000',
  pix: { payload: '000201BR.GOV.BCB.PIX', expiresAt: null },
  ...patch,
});
const show = (patch: Parameters<typeof charge>[0]) =>
  render(
    <FeedbackProvider>
      <ChargeResultModal result={charge(patch)} onClose={vi.fn()} />
    </FeedbackProvider>,
  );

afterEach(cleanup);

test.each([
  ['CANCELED', 'Cobrança cancelada'],
  ['DELETED', 'Cobrança cancelada'],
  ['REFUNDED', 'Cobrança estornada'],
])('cobrança %s não oferece linha digitável, PIX nem boleto', (status, title) => {
  show({ status });
  expect(screen.getByRole('dialog', { name: title })).toBeTruthy();
  expect(screen.queryByText(/0019/)).toBeNull();
  expect(screen.queryByText(/000201BR/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Baixar boleto/ })).toBeNull();
  expect(screen.getByText(/não vale mais/)).toBeTruthy();
});

test('cobrança em aberto e recebida', () => {
  show({});
  expect(screen.getByRole('dialog', { name: 'Cobrança emitida' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Baixar boleto/ })).toBeTruthy();
  cleanup();
  show({ status: 'RECEIVED' });
  expect(screen.getByRole('dialog', { name: 'Cobrança recebida' })).toBeTruthy();
});

test('emissão de registro vencido mostra o vencimento da cobrança e explica a mudança', () => {
  show({ dueDate: '2026-12-02', chargeDueDate: '2026-12-22' });
  expect(screen.getByText('Vencimento da cobrança')).toBeTruthy();
  expect(screen.getByText('22/12/2026')).toBeTruthy();
  expect(screen.getByText(/02\/12\/2026, já passou/)).toBeTruthy();
  cleanup();
  show({ dueDate: '2026-12-22', chargeDueDate: '2026-12-22' });
  expect(screen.queryByText(/já passou/)).toBeNull();
});

test('mostra o que o provedor não aceitou como foi pedido', () => {
  show({ notice: 'A mensagem do boleto aceita até 400 letras: o texto saiu cortado.' });
  expect(screen.getByText(/até 400 letras/)).toBeTruthy();
});
