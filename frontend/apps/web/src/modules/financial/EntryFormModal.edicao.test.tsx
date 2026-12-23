import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import EntryFormModal from './EntryFormModal';

vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'u1', name: 'Eu' } }) }));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const lancamento = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  direction: 'IN',
  kind: 'STANDALONE',
  settled: false,
  dueDate: '2026-11-03',
  settledAt: null,
  counterpartId: 'c1',
  counterpart: { id: 'c1', name: 'Contato' },
  description: 'Lançamento',
  value: '100',
  documentNumber: null,
  attachments: [],
  categoryId: 'k2',
  category: { id: 'k2', name: 'Outra', color: 'var(--primary)', parentId: null },
  costCenterId: null,
  accountId: 'a1',
  matterId: null,
  matter: null,
  recurringMonthly: false,
  recurrenceGroupId: null,
  billId: null,
  isTransfer: false,
  chargeExternalId: null,
  chargeStatus: null,
  ...over,
});

/** Abre o formulário e devolve o que os testes consultam; `entry` pode mudar no servidor durante a edição. */
function abrir(over?: Record<string, unknown>, kind = 'FINANCIAL_IN') {
  const server = { entry: lancamento(over), entriesCount: 1 };
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/financial/accounts')
      return [
        { id: 'a1', name: 'Caixa', isActive: true, isDefault: true, chargeEnabled: true },
        { id: 'a2', name: 'Banco', isActive: true, isDefault: false, chargeEnabled: true },
      ] as never;
    if (path === '/financial/categories')
      return {
        items: [
          {
            id: 'k1',
            name: 'Honorários',
            defaultFor: 'HONORARY',
            allowsEntries: true,
            status: 'ACTIVE',
            entriesCount: server.entriesCount,
          },
          {
            id: 'k2',
            name: 'Outra',
            defaultFor: null,
            allowsEntries: true,
            status: 'ACTIVE',
            entriesCount: 0,
          },
        ],
      } as never;
    if (path === '/lookups/members')
      return [
        { userId: 'u1', name: 'Eu', status: 'ACTIVE' },
        { userId: 'u2', name: 'Colega', status: 'ACTIVE' },
        { userId: 'u3', name: 'Quem saiu', status: 'INACTIVE' },
      ] as never;
    if (String(path).startsWith('/financial/entries/')) return server.entry as never;
    return [] as never;
  });
  const put = vi.spyOn(api, 'put').mockImplementation(async () => server.entry as never);
  const post = vi.spyOn(api, 'post').mockImplementation(async () => ({ status: 'PENDING' }) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <EntryFormModal kind={kind as never} context={over ? { editId: 'e1' } : {}} onClose={onClose} />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { server, put, post, client, onClose };
}

const campo = (nome: string) => screen.getByRole('textbox', { name: nome }) as HTMLInputElement;
const carregado = () => waitFor(() => expect(campo('Descrição').value).toBe('Lançamento'));
const select = (id: string) => document.getElementById(id) as HTMLSelectElement;
const salvar = () => fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

it('manda só o que mudou, sem desfazer a baixa registrada por outra pessoa', async () => {
  const { server, put, client } = abrir({ recurringMonthly: true, recurrenceGroupId: 'g1' });
  await carregado();
  fireEvent.change(campo('Descrição'), { target: { value: 'Texto corrigido' } });
  server.entry = lancamento({
    recurringMonthly: true,
    recurrenceGroupId: 'g1',
    settled: true,
    settledAt: '2026-12-11',
  });
  await act(async () => client.invalidateQueries({ queryKey: ['financial'] }));
  fireEvent.click(screen.getByRole('radio', { name: 'Este e os próximos em aberto' }));
  salvar();
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][1]).toEqual({ description: 'Texto corrigido', scope: 'following' });
});

it('não diz que alterou os próximos quando nenhum campo mudou', async () => {
  const { put, onClose } = abrir({ recurringMonthly: true, recurrenceGroupId: 'g1' });
  await carregado();
  fireEvent.click(screen.getByRole('radio', { name: 'Este e os próximos em aberto' }));
  salvar();
  expect(await screen.findByText(/abra o próximo lançamento da série/)).toBeTruthy();
  expect(screen.queryByText('O lançamento foi alterado.')).toBeNull();
  expect(put).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  // Com a mudança feita agora, salva e leva aos próximos.
  fireEvent.change(campo('Descrição'), { target: { value: 'Texto corrigido' } });
  salvar();
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][1]).toEqual({ description: 'Texto corrigido', scope: 'following' });
});

it('mantém o processo que a pessoa não vê e só o desvincula de propósito', async () => {
  const { put } = abrir({ matterId: 'm1', matter: null });
  await carregado();
  expect((document.getElementById('en-matter') as HTMLInputElement).value).toBe('Processo');
  fireEvent.change(campo('Número do documento'), { target: { value: 'NF 7' } });
  salvar();
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][1]).toEqual({ documentNumber: 'NF 7', scope: 'this' });
});

it('exige a data do recebimento quando o lançamento está recebido', async () => {
  const { put } = abrir({ settled: true, settledAt: '2026-11-05' });
  await carregado();
  fireEvent.change(campo('Recebida em'), { target: { value: '' } });
  fireEvent.blur(campo('Recebida em'));
  salvar();
  await waitFor(() => expect(campo('Recebida em').getAttribute('aria-invalid')).toBe('true'));
  expect(put).not.toHaveBeenCalled();
});

it('não acusa alteração em lançamento novo que ninguém preencheu', async () => {
  const { onClose } = abrir();
  await waitFor(() => expect(select('en-acc').value).toBe('a1'));
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  cleanup();

  // Já com algo preenchido, a saída continua perguntando.
  const outro = abrir();
  await waitFor(() => expect(select('en-acc').value).toBe('a1'));
  fireEvent.change(select('en-acc'), { target: { value: 'a2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  await screen.findByText('Descartar alterações?');
  expect(outro.onClose).not.toHaveBeenCalled();
});

it('mantém a categoria escolhida quando a lista de categorias é recarregada', async () => {
  const { server, client } = abrir();
  await waitFor(() => expect(select('en-cat').options.length).toBeGreaterThan(1));
  fireEvent.click(screen.getByRole('radio', { name: 'Honorário' }));
  await waitFor(() => expect(select('en-cat').value).toBe('k1'));
  fireEvent.change(select('en-cat'), { target: { value: 'k2' } });
  server.entriesCount = 2;
  await act(async () => client.invalidateQueries({ queryKey: ['financial', 'categories'] }));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(select('en-cat').value).toBe('k2');
});

it.each([
  ['sem cobrança', {}],
  ['com a cobrança cancelada', { chargeExternalId: 'pay_1', chargeStatus: 'CANCELED' }],
])('emite o boleto de um lançamento já salvo, %s', async (_nome, over) => {
  const { put, post } = abrir(over);
  await carregado();
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Salvar e emitir boleto' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e emitir boleto' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/financial/entries/e1/charge', { billingType: 'UNDEFINED' }),
  );
  expect(put).toHaveBeenCalledTimes(1);
});

it('não oferece outra emissão com a cobrança viva e avisa quando a conta perdeu o provedor dela', async () => {
  abrir({ chargeExternalId: 'pay_1', chargeStatus: 'PENDING', chargeDetached: true });
  await carregado();
  expect(screen.queryByRole('button', { name: 'Salvar e emitir boleto' })).toBeNull();
  expect(screen.getByText(/O cliente ainda pode pagar o boleto ou Pix antigo/)).toBeTruthy();
});

it('não oferece "Este e os próximos" em série já encerrada', async () => {
  abrir({ recurrenceGroupId: 'g1', recurringMonthly: false });
  await carregado();
  expect(screen.queryByRole('radio', { name: 'Este e os próximos em aberto' })).toBeNull();
});

it('lista só quem está ativo como responsável da transferência', async () => {
  abrir(undefined, 'TRANSFER');
  await waitFor(() => expect(select('tr-resp').options.length).toBe(2));
  expect([...select('tr-resp').options].map((option) => option.textContent)).toEqual(['Eu', 'Colega']);
});

it('emite pela fatura o boleto do lançamento que veio dela', async () => {
  const { post } = abrir({ billId: 'f1', bill: { id: 'f1', number: 7, status: 'OPEN' } });
  await carregado();
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Salvar e emitir boleto' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e emitir boleto' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/financial/bills/f1/charge', { billingType: 'UNDEFINED' }),
  );
});

it.each([
  ['do recebimento', 'FINANCIAL_IN', 'Recebida em'],
  ['da transferência', 'TRANSFER', 'Data'],
])('avisa quando a data %s está no futuro', async (_nome, kind, field) => {
  const warning = /está no futuro, mas o valor já entra no saldo de hoje/;
  abrir(undefined, kind);
  if (kind !== 'TRANSFER') fireEvent.click(screen.getByRole('button', { name: 'Recebida' }));
  expect(screen.queryByText(warning)).toBeNull();
  fireEvent.change(campo(field), { target: { value: '05/01/2062' } });
  fireEvent.blur(campo(field));
  expect(await screen.findByText(warning)).toBeTruthy();
});

it('sem conexão, a edição espera o lançamento em vez de mostrar um formulário vazio', async () => {
  onlineManager.setOnline(false);
  try {
    abrir({});
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole('textbox', { name: 'Descrição' })).toBeNull();
  } finally {
    onlineManager.setOnline(true);
  }
});
