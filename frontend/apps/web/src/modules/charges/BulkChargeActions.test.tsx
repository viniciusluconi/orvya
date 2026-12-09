import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import type { ChargeRow } from './api';
import { BulkChargeActions, BulkChargeReview } from './BulkChargeActions';
import { InvoiceModal } from './InvoiceModal';
import { LinkEntryModal } from './LinkEntryModal';

vi.mock('./ChargeFormModal', () => ({
  ChargeFormModal: ({ charge, onSaved, onClose, review }: any) => (
    <div>
      <p>{review.label}</p>
      <p>{charge.value}</p>
      <button
        onClick={() => {
          onSaved(charge, false);
          onClose();
        }}
      >
        Salvar cobrança
      </button>
      <button onClick={review.onSkip}>Pular</button>
      <button onClick={onClose}>Fechar revisão</button>
    </div>
  ),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
const row = (id: string, extra = {}) =>
  ({
    id,
    kind: 'CHARGE',
    customerName: id,
    customerEmail: `${id}@example.test`,
    removable: true,
    value: '100.00',
    ...extra,
  }) as ChargeRow;
function open(children: React.ReactNode) {
  const client = new QueryClient();
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>{children}</FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('envia cada cobrança ao e-mail do seu cliente e mantém selecionados os itens sem destino válido', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const done = vi.fn(),
    close = vi.fn();
  open(
    <BulkChargeActions
      accountId="account"
      rows={[row('a'), row('b', { customerEmail: null })]}
      action="EMAIL"
      onDone={done}
      onClose={close}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Enviar e-mails' }));
  await waitFor(() => expect(done).toHaveBeenCalledWith(['b']));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/financial/charges/a/resend', {
    accountId: 'account',
    email: 'a@example.test',
  });
  expect(close).toHaveBeenCalledTimes(1);
});

it('registra a baixa somente das cobranças abertas e preserva pagas e carnês na seleção', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const done = vi.fn();
  open(
    <BulkChargeActions
      accountId="account"
      rows={[
        row('a'),
        row('paid', { removable: false }),
        row('carnet', { kind: 'CARNET', carnet: { id: 'c', parcels: 3 } }),
      ]}
      action="SETTLE"
      onDone={done}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(new Set(done.mock.calls[0][0])).toEqual(new Set(['paid', 'carnet']));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/financial/charges/a/settle', { accountId: 'account' });
});

it('revisa cada cobrança com seu valor próprio e só remove da seleção os itens salvos', () => {
  const processed = vi.fn(),
    close = vi.fn();
  open(
    <BulkChargeReview
      accountId="account"
      rows={[row('a'), row('b', { value: '250.00' })]}
      mode="EDIT"
      onProcessed={processed}
      onClose={close}
    />,
  );
  expect(screen.getByText('100.00')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar cobrança' }));
  expect(processed).toHaveBeenCalledWith('a');
  expect(screen.getByText('250.00')).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Fechar revisão' }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(processed).toHaveBeenCalledTimes(1);
});

/** Consulta sem novas tentativas: a falha aparece logo, como depois das tentativas da tela. */
function openOnce(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>{children}</FeedbackProvider>
    </QueryClientProvider>,
  );
}
const entry = (id: string, value: string, extra = {}) => ({
  id,
  description: `Honorários ${id}`,
  counterpart: { id: 'c', name: 'Ana Lima' },
  dueDate: '2026-11-20',
  value,
  settled: false,
  billId: null,
  chargeExternalId: null,
  chargeStatus: null,
  ...extra,
});

it('vincula a cobrança ao lançamento escolhido na lista de opções do design system, só com os compatíveis', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    items: [entry('e1', '100.00'), entry('e2', '250.00'), entry('e3', '100.00', { settled: true })],
    nextCursor: null,
    total: 3,
  });
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const close = vi.fn();
  openOnce(
    <LinkEntryModal accountId="account" charge={row('a', { dueDate: '2026-11-20' })} onClose={close} />,
  );
  const group = await screen.findByRole('radiogroup', { name: 'Lançamentos em aberto' });
  // Só a entrada em aberto com o mesmo valor da cobrança.
  expect(screen.getAllByRole('radio')).toHaveLength(1);
  fireEvent.click(screen.getByRole('radio', { name: /^Honorários e1 · Ana Lima · vence 20\/11\/2026/ }));
  expect(group).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Vincular' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/financial/charges/a/link-entry', {
      accountId: 'account',
      entryId: 'e1',
    }),
  );
  await waitFor(() => expect(close).toHaveBeenCalled());
});

it('com falha ao carregar os lançamentos, mostra o erro com "Tentar novamente" e não o vazio', async () => {
  const get = vi.spyOn(api, 'get').mockRejectedValue(new Error('falha'));
  openOnce(
    <LinkEntryModal accountId="account" charge={row('a', { dueDate: '2026-11-20' })} onClose={vi.fn()} />,
  );
  expect(await screen.findByText('Não foi possível carregar os lançamentos.')).toBeTruthy();
  expect(screen.queryByText('Nenhum lançamento compatível')).toBeNull();
  get.mockResolvedValue({ items: [], nextCursor: null, total: 0 });
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Nenhum lançamento compatível')).toBeTruthy();
});

it('explica quando uma nota fiscal não pode ser emitida e permite seguir para o próximo item', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ canIssue: false, invoice: null });
  const skip = vi.fn();
  open(
    <InvoiceModal
      accountId="account"
      charge={row('a')}
      onClose={vi.fn()}
      review={{ label: '1 de 2', onSkip: skip }}
    />,
  );
  await screen.findByText('Esta cobrança não possui nota fiscal e não está disponível para emissão.');
  expect(screen.queryByText('Carregando…')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Próxima cobrança' }));
  expect(skip).toHaveBeenCalledTimes(1);
});
