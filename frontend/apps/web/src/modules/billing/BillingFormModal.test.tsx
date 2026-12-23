import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { QuickAddContext, QuickAddKind } from '@/app/quickAdd';
import BillingFormModal from './BillingFormModal';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<object>()),
  useMe: () => ({ user: { id: 'u1', name: 'Ana Souza' } }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const links = {
  matterId: 'm1',
  matter: { id: 'm1', title: 'Processo da cliente' },
  consultationId: null,
  consultation: null,
  clientId: 'c1',
  client: { id: 'c1', name: 'Cliente Um' },
  responsibleId: 'u1',
};
const honorary = {
  ...links,
  id: 'h1',
  kind: 'FIXED',
  status: 'TO_BILL',
  description: 'Entrada',
  dueDate: '2026-11-10T00:00:00.000Z',
  value: '1000',
  successPct: null,
  alertOnClose: false,
  billId: null,
};
const success = {
  ...honorary,
  id: 'h2',
  kind: 'SUCCESS_PERCENTAGE',
  status: 'PENDING_SUCCESS',
  description: '20% do proveito',
  dueDate: null,
  value: null,
  successPct: '12.5',
};
type Row = { id: string } & Record<string, unknown>;

function mount(kind: QuickAddKind, row?: Row, context: QuickAddContext = {}) {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path === '/lookups/members'
        ? [{ userId: 'u1', name: 'Ana Souza' }]
        : row && path.endsWith(`/${row.id}`)
          ? row
          : []) as never,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  const ui: ReactElement = (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <BillingFormModal kind={kind} context={{ ...context, editId: row?.id }} onClose={onClose} />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(ui), client, onClose };
}
const value = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label).value;
const loaded = (label: string | RegExp, text: string) => waitFor(() => expect(value(label)).toBe(text));
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

it('edição do honorário: sem processo ou atendimento não salva', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  mount('HONORARY', honorary);
  await loaded(/^Processo ou atendimento/, 'Processo da cliente');
  fireEvent.click(screen.getByLabelText(/^Processo ou atendimento/));
  fireEvent.click(await screen.findByText('Limpar seleção'));
  click('Salvar');
  await waitFor(() => expect(screen.getAllByText(/Obrigatório/).length).toBeGreaterThan(0));
  expect(put).not.toHaveBeenCalled();
});

it('edição do honorário: sem vencimento não salva', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  mount('HONORARY', honorary);
  await loaded('Vencimento linha 1', '10/11/2026');
  fireEvent.change(screen.getByLabelText('Vencimento linha 1'), { target: { value: '' } });
  fireEvent.blur(screen.getByLabelText('Vencimento linha 1'));
  click('Salvar');
  await waitFor(() => expect(screen.getAllByText(/Obrigatório/).length).toBeGreaterThan(0));
  expect(put).not.toHaveBeenCalled();
});

it('edição do honorário com % no êxito: percentual apagado não diz que salvou', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  mount('HONORARY_SUCCESS', success);
  await waitFor(() => expect(value(/^% de honorário/)).not.toBe(''));
  fireEvent.change(screen.getByLabelText(/^% de honorário/), { target: { value: '' } });
  click('Salvar');
  await waitFor(() => expect(screen.getAllByText(/Obrigatório/).length).toBeGreaterThan(0));
  expect(put).not.toHaveBeenCalled();
});

it('a quantidade de linhas a adicionar sai no singular e no plural', async () => {
  mount('HONORARY');
  const count = await screen.findByLabelText('Quantidade de linhas');
  expect(screen.getByText('linha')).toBeTruthy();
  fireEvent.change(count, { target: { value: '3' } });
  expect(screen.getByText('linhas')).toBeTruthy();
});
