import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { FieldHistory } from './FieldHistory';
import type { HistoryItem } from './api';

const permissions = vi.hoisted(() => ({ readOnly: false, can: () => true }));
vi.mock('@/lib/auth', () => ({ usePerms: () => permissions }));

const item = (over: Partial<HistoryItem>): HistoryItem => ({
  auditId: 'a1',
  at: '2026-12-16T15:00:00.000Z',
  kind: 'CHANGE',
  field: 'name',
  label: 'Nome',
  before: 'Ana',
  after: 'Ana Lima',
  beforeText: 'Ana',
  afterText: 'Ana Lima',
  actorId: 'u1',
  actorName: 'Bruno',
  source: 'PERSON',
  restored: false,
  restorable: true,
  ...over,
});
const ITEMS = [
  item({}),
  item({ auditId: 'a2', field: 'nickname', label: 'Apelido', beforeText: null, afterText: 'Aninha', source: 'CAPTAIN' }),
  item({ auditId: 'a3', field: 'phones', label: 'Telefones', restorable: false, actorName: null, source: 'IMPORT' }),
  item({ auditId: 'a0', kind: 'CREATE', field: null, label: 'Cadastro', restorable: false }),
];
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  permissions.readOnly = false;
});

function renderHistory() {
  vi.spyOn(api, 'get').mockResolvedValue(ITEMS as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter>
          <FieldHistory entity="CONTACT" id="c1" />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('mostra antes, depois, quem e por onde; filtra por campo', async () => {
  renderHistory();
  const list = await screen.findByRole('list', { name: 'Alterações' });
  const rows = within(list).getAllByRole('listitem');
  expect(rows).toHaveLength(4);
  expect(rows[0].textContent).toContain('Ana');
  expect(rows[0].textContent).toContain('Ana Lima');
  expect(rows[0].textContent).toContain('Bruno');
  // Assistente em nome de quem confirmou; importação sem pessoa mostra a origem.
  expect(rows[1].textContent).toContain('(vazio)');
  expect(rows[1].textContent).toContain('Bruno · Assistente');
  expect(rows[2].textContent).toContain('Importação');
  expect(within(rows[2]).queryByRole('button', { name: /Restaurar/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('Campo'), { target: { value: 'nickname' } });
  expect(within(screen.getByRole('list', { name: 'Alterações' })).getAllByRole('listitem')).toHaveLength(1);
});

it('restaurar confirma e volta o valor anterior', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue([] as never);
  renderHistory();
  fireEvent.click(await screen.findByRole('button', { name: 'Restaurar Nome: voltar a Ana' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Restaurar' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/history/CONTACT/c1/restore', { auditId: 'a1', field: 'name' }),
  );
});

it('no escritório somente leitura, não mostra Restaurar', async () => {
  permissions.readOnly = true;
  renderHistory();
  await screen.findByRole('list', { name: 'Alterações' });
  expect(screen.queryByRole('button', { name: /Restaurar/ })).toBeNull();
});
