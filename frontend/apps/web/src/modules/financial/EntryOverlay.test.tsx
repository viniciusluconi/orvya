import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { Entry } from './api';
import { EntryViewModal } from './EntryOverlay';

const { quickAdd } = vi.hoisted(() => ({ quickAdd: vi.fn() }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => quickAdd }));
const clients: QueryClient[] = [];
let entry: Entry;
beforeEach(() => {
  quickAdd.mockReset();
  entry = {
    id: 'entry',
    direction: 'IN',
    kind: 'STANDALONE',
    description: 'Recebimento de honorários',
    value: '100.00',
    status: 'pending',
    settled: false,
    dueDate: '2026-11-03',
    settledAt: null,
    counterpart: { id: 'contact', name: 'Cliente' },
    accountId: 'account',
    account: { id: 'account', name: 'Caixa', chargeEnabled: false, chargeProvider: null },
    category: { id: 'category', name: 'Honorários', color: 'var(--primary)', parentId: null },
    costCenter: null,
    matter: null,
    billId: null,
    attachments: [],
    isTransfer: false,
    documentNumber: null,
    recurrenceGroupId: null,
    chargeExternalId: null,
    counterpartId: 'contact',
    categoryId: 'category',
    costCenterId: null,
    matterId: null,
    recurringMonthly: false,
    transferId: null,
    chargeStatus: null,
    chargeUrl: null,
    boletoUrl: null,
    identificationField: null,
    pixPayload: null,
  };
  vi.spyOn(api, 'get').mockImplementation(async (url) =>
    url === '/financial/accounts' ? ([{ ...entry.account, isActive: true }] as never) : (entry as never),
  );
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
function setup(readOnly = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <FeedbackProvider>
          <EntryViewModal id="entry" onClose={onClose} readOnly={readOnly} />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onClose;
}
it('abre em visualização e só inicia a edição pela ação Editar', async () => {
  setup();
  await screen.findByRole('dialog', { name: 'Lançamento: Recebimento de honorários' });
  expect(screen.getByText('Cliente')).toBeTruthy();
  expect(screen.getByText('R$ 100,00')).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Descrição' })).toBeNull();
  expect(quickAdd).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  expect(quickAdd).toHaveBeenCalledWith('FINANCIAL_IN', { editId: 'entry' });
});
it.each(['IN', 'OUT'] as const)(
  'confirma a baixa de %s com data e conta, pelo modal de visualização',
  async (direction) => {
    entry.direction = direction;
    const post = vi
      .spyOn(api, 'post')
      .mockImplementation(async () => ({ ...entry, settled: true, status: 'settled' }) as never);
    const onClose = setup();
    fireEvent.click(
      await screen.findByRole('button', {
        name: direction === 'IN' ? 'Marcar como recebida' : 'Marcar como paga',
      }),
    );
    const completion = await screen.findByRole('dialog', {
      name: direction === 'IN' ? 'Marcar como recebida' : 'Marcar como paga',
    });
    expect(post).not.toHaveBeenCalled();
    await within(completion).findByRole('button', { name: /Arraste os documentos aqui/ });
    fireEvent.click(
      within(completion).getByRole('button', {
        name: direction === 'IN' ? 'Confirmar recebimento' : 'Confirmar pagamento',
      }),
    );
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/financial/entries/entry/settle', {
        date: expect.any(String),
        accountId: 'account',
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  },
);
it('solicita confirmação para reabrir um lançamento baixado', async () => {
  entry.settled = true;
  entry.status = 'settled';
  const post = vi.spyOn(api, 'post').mockResolvedValue({ ...entry, settled: false, status: 'pending' });
  setup();
  fireEvent.click(await screen.findByRole('button', { name: 'Desfazer baixa' }));
  const prompt = await screen.findByRole('dialog', { name: 'Desfazer baixa deste lançamento?' });
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(within(prompt).getByRole('button', { name: 'Desfazer baixa' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/financial/entries/entry/unsettle'));
});
it('visualiza transferências sem oferecer edição ou baixa indevidas', async () => {
  entry.isTransfer = true;
  entry.settled = true;
  entry.status = 'settled';
  setup();
  await screen.findByText(
    'Transferências são sempre realizadas. Para alterar a transferência, exclua-a e crie outra.',
  );
  expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Desfazer baixa' })).toBeNull();
});
it('respeita o modo somente leitura inclusive nos anexos', async () => {
  setup(true);
  const button = await screen.findByRole('button', { name: 'Editar' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Marcar como recebida' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(screen.queryByRole('button', { name: /Arraste os documentos aqui/ })).toBeNull();
});
it('mostra o valor recebido quando a cobrança foi paga com juros, multa ou desconto', async () => {
  Object.assign(entry, {
    settled: true,
    status: 'settled',
    settledAt: '2026-11-05',
    chargeStatus: 'RECEIVED',
    chargePaidValue: '103.5',
  });
  setup();
  expect((await screen.findByText('Valor recebido')).parentElement!.textContent).toMatch(/R\$\s103,50/);
  cleanup();
  // Estornada e recebida por fora depois: vale o lançamento.
  entry.chargeStatus = 'REFUNDED';
  setup();
  await screen.findByText('R$ 100,00');
  expect(screen.queryByText('Valor recebido')).toBeNull();
});
it('só diz que é mensal enquanto a série continua', async () => {
  entry.recurrenceGroupId = 'grupo';
  setup();
  await screen.findByText('Categoria');
  expect(screen.queryByText('Recorrência')).toBeNull();
  cleanup();
  entry.recurringMonthly = true;
  setup();
  expect(await screen.findByText('Recorrência')).toBeTruthy();
});

it('avisa que o boleto antigo continua valendo depois de a conta perder o provedor, na ficha e na baixa', async () => {
  Object.assign(entry, { chargeExternalId: 'pay_1', chargeStatus: 'PENDING', chargeDetached: true });
  setup();
  expect(await screen.findByText(/não usa mais o provedor que emitiu a cobrança/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Marcar como recebida' }));
  const dialog = await screen.findByRole('dialog', { name: 'Marcar como recebida' });
  expect(await within(dialog).findByText(/não usa mais o provedor que emitiu a cobrança/)).toBeTruthy();
});
