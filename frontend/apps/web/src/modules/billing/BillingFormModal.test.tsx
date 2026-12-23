import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { closeDocumentViewer, getCurrentDocument } from '@/components/document-viewer/viewerStore';
import type { QuickAddContext, QuickAddKind } from '@/app/quickAdd';
import BillingFormModal from './BillingFormModal';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<object>()),
  useMe: () => ({ user: { id: 'u1', name: 'Ana Souza' } }),
}));
afterEach(() => {
  closeDocumentViewer();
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
const expense = {
  ...links,
  id: 'x1',
  kind: 'CLIENT_EXPENSE',
  status: 'TO_REIMBURSE',
  description: 'Custas',
  date: '2026-11-10T00:00:00.000Z',
  value: '100',
  billId: null,
  attachments: [
    { id: 'a'.repeat(64), index: 0, name: 'guia.pdf' },
    { id: 'b'.repeat(64), index: 1, name: 'planilha.xlsx' },
  ],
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

it.each([
  ['HONORARY', honorary, 'Valor linha 1'],
  ['HONORARY_SUCCESS', success, /^% de honorário/],
  ['EXPENSE', expense, 'Valor linha 1'],
] as const)('edição de %s: cancelar sem mudar nada fecha sem perguntar', async (kind, row, field) => {
  const { onClose } = mount(kind, row);
  await waitFor(() => expect(value(field)).not.toBe(''));
  await loaded(/^Responsável/, 'Ana Souza');
  click('Cancelar');
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(screen.queryByText('Descartar alterações?')).toBeNull();
});

it('mostra que o responsável saiu do escritório em vez do campo vazio', async () => {
  mount('HONORARY', { ...honorary, responsibleId: 'u9' });
  await loaded(/^Responsável/, 'Fora da equipe');
});

it('honorário com % no êxito: informar o valor do êxito leva para "A faturar"', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  mount('HONORARY_SUCCESS', success);
  await loaded(/^% de honorário/, '12,5');
  fireEvent.change(screen.getByLabelText(/^Valor do honorário/), { target: { value: '500000' } });
  // Valor sem vencimento não salva: todo honorário a faturar tem data.
  click('Salvar');
  await waitFor(() => expect(screen.getAllByText('Obrigatório').length).toBeGreaterThan(0));
  expect(put).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/^Vencimento/), { target: { value: '10/12/2026' } });
  fireEvent.blur(screen.getByLabelText(/^Vencimento/));
  click('Salvar');
  await waitFor(() => expect(put).toHaveBeenCalledOnce());
  expect(put.mock.calls[0]).toEqual(['/honoraries/h2', { value: '5000.00', dueDate: '2026-12-10' }]);
});

it('honorário com % no êxito: sem valor continua aguardando o êxito', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  mount('HONORARY_SUCCESS', success);
  await loaded(/^% de honorário/, '12,5');
  click('Salvar');
  await waitFor(() => expect(put).toHaveBeenCalledOnce());
  expect(put.mock.calls[0]).toEqual(['/honoraries/h2', {}]);
});

it.each([
  ['HONORARY', honorary, '/honoraries/h1'],
  ['EXPENSE', expense, '/expenses/x1'],
] as const)(
  'edição de %s: manda só o que mudou, sem desfazer o que outra pessoa alterou',
  async (kind, row, path) => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
    mount(kind, row);
    await loaded(/^Responsável/, 'Ana Souza');
    fireEvent.change(screen.getByLabelText('Descrição linha 1'), { target: { value: 'Texto corrigido' } });
    click('Salvar');
    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(put.mock.calls[0]).toEqual([path, { description: 'Texto corrigido' }]);
  },
);

it('cadastro com % no êxito não pede o valor do êxito', async () => {
  mount('HONORARY_SUCCESS');
  await screen.findByLabelText(/^% de honorário/);
  expect(screen.queryByLabelText(/^Valor do honorário/)).toBeNull();
});

it('anexo da despesa abre e baixa pela identidade, não só pela posição', async () => {
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined as never);
  const file = vi.spyOn(api, 'file').mockResolvedValue({ blob: new Blob() } as never);
  mount('EXPENSE', {
    ...expense,
    attachments: [...expense.attachments, { id: 'c'.repeat(64), index: 2, name: 'recibo.docx' }],
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Baixar planilha.xlsx' }));
  await waitFor(() =>
    expect(download).toHaveBeenCalledWith(
      '/expenses/x1/attachments/1',
      { id: 'b'.repeat(64) },
      'planilha.xlsx',
    ),
  );
  click('recibo.docx');
  const source = getCurrentDocument();
  expect(source?.edit).toEqual({
    type: 'expenseAttachment',
    id: 'x1',
    index: 2,
    attachmentId: 'c'.repeat(64),
  });
  await source?.load(new AbortController().signal);
  expect(file.mock.calls[0].slice(0, 2)).toEqual(['/expenses/x1/attachments/2', { id: 'c'.repeat(64) }]);
});

it('remover anexo da despesa pede confirmação, atualiza a lista e não acusa alteração', async () => {
  const del = vi
    .spyOn(api, 'del')
    .mockResolvedValue({ ...expense, attachments: [{ ...expense.attachments[1], index: 0 }] } as never);
  const { client, onClose } = mount('EXPENSE', expense);
  fireEvent.click(await screen.findByRole('button', { name: 'Remover guia.pdf' }));
  const dialog = await screen.findByRole('dialog', { name: 'Excluir documento?' });
  expect(dialog.textContent).toContain('guia.pdf');
  expect(del).not.toHaveBeenCalled();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  vi.mocked(api.get).mockResolvedValue({
    ...expense,
    attachments: [{ ...expense.attachments[1], index: 0 }],
  } as never);
  click('Excluir');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Remover guia.pdf' })).toBeNull());
  expect(del).toHaveBeenCalledWith(`/expenses/x1/attachments/0?id=${'a'.repeat(64)}`);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['billing'] });
  click('Cancelar');
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});

it('remover comprovante de despesa já faturada avisa o que se perde', async () => {
  const del = vi.spyOn(api, 'del').mockResolvedValue(expense as never);
  mount('EXPENSE', { ...expense, status: 'REIMBURSED', billId: 'b1' });
  fireEvent.click(await screen.findByRole('button', { name: 'Remover guia.pdf' }));
  expect((await screen.findByRole('dialog', { name: 'Excluir documento?' })).textContent).toMatch(
    /já foi faturada/,
  );
  expect(del).not.toHaveBeenCalled();
});

it.each([
  ['HONORARY', { ...honorary, status: 'BILLED', billId: 'b1' }, 'Descrição linha 1', 'Honorário'],
  [
    'HONORARY_SUCCESS',
    { ...success, status: 'RECEIVED', billId: 'b1', value: '10' },
    /^% de honorário/,
    'Honorário com % no êxito',
  ],
  ['EXPENSE', { ...expense, status: 'BILLED', billId: 'b1' }, 'Descrição linha 1', 'Despesa'],
] as const)('%s já faturado abre só para consulta', async (kind, row, field, title) => {
  const { onClose } = mount(kind, row);
  expect(await screen.findByText(/cancele a fatura antes/)).toBeTruthy();
  expect(screen.getByRole('dialog', { name: title })).toBeTruthy();
  expect(screen.getByLabelText(field).matches(':disabled')).toBe(true);
  expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
  if (kind === 'EXPENSE') expect(screen.getByRole('button', { name: 'Baixar guia.pdf' })).toBeTruthy();
  const close = screen.getAllByRole('button', { name: 'Fechar' });
  fireEvent.click(close[close.length - 1]);
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});

const pick = (names: string[], input = 0) =>
  fireEvent.change(document.querySelectorAll<HTMLInputElement>('input[type="file"]')[input], {
    target: { files: names.map((name) => new File(['x'], name)) },
  });

it('anexo recusado depois de gravar a despesa: a lista mostra o valor novo', async () => {
  vi.spyOn(api, 'put').mockResolvedValue(expense as never);
  vi.spyOn(api, 'upload').mockRejectedValue(new ApiError(500, 'INTERNAL', 'Falha sintética.'));
  const { client } = mount('EXPENSE', expense);
  await loaded('Valor linha 1', '100,00');
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  fireEvent.change(screen.getByLabelText('Valor linha 1'), { target: { value: '15000' } });
  pick(['nota.pdf']);
  click('Salvar');
  await waitFor(() => expect(screen.getAllByText(/o envio dos anexos falhou/).length).toBeGreaterThan(0));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['billing'] });
  expect(value('Valor linha 1')).toBe('150,00');
});

it('anexo recusado: a nova tentativa grava o campo que voltou ao que era e não devolve o vínculo antigo', async () => {
  // Enquanto o formulário está aberto, outra pessoa troca o processo da despesa.
  const put = vi.spyOn(api, 'put').mockImplementation(
    async (_path, body) =>
      ({
        ...expense,
        ...(body as object),
        matterId: 'm2',
        matter: { id: 'm2', title: 'Outro processo' },
      }) as never,
  );
  const upload = vi
    .spyOn(api, 'upload')
    .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Falha sintética.'))
    .mockResolvedValue({} as never);
  const { onClose } = mount('EXPENSE', { ...expense, value: '100.00' });
  await loaded('Valor linha 1', '100,00');
  await loaded(/^Responsável/, 'Ana Souza');
  fireEvent.change(screen.getByLabelText('Descrição linha 1'), { target: { value: 'Custas do recurso' } });
  pick(['nota.pdf']);
  click('Salvar');
  await waitFor(() => expect(screen.getAllByText(/o envio dos anexos falhou/).length).toBeGreaterThan(0));
  fireEvent.change(screen.getByLabelText('Descrição linha 1'), { target: { value: 'Custas' } });
  click('Salvar');
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(upload).toHaveBeenCalledTimes(2);
  expect(put.mock.calls.map((call) => call[1])).toEqual([
    { description: 'Custas do recurso' },
    { description: 'Custas' },
  ]);
});

it('anexo recusado depois de gravar: voltar ao valor de antes grava de novo, só o que mudou', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...expense, value: '150.00' } as never);
  const upload = vi
    .spyOn(api, 'upload')
    .mockRejectedValue(new ApiError(400, 'INVALID_FILE', 'Falha sintética.'));
  const { onClose } = mount('EXPENSE', { ...expense, value: '100.25' });
  await loaded('Valor linha 1', '100,25');
  const type = (label: string, text: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
  const save = async (times: number) => {
    click('Salvar');
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(times));
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Salvar' }).disabled).toBe(false),
    );
  };
  type('Valor linha 1', '15000');
  pick(['nota.pdf']);
  await save(1);
  type('Valor linha 1', '10025');
  type('Descrição linha 1', 'Custas iniciais');
  await save(2);
  type('Descrição linha 1', 'Custas');
  await save(3);
  // Sem mais nada a mudar, só os anexos vão de novo.
  upload.mockResolvedValue([] as never);
  click('Salvar');
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(put.mock.calls.map(([, body]) => body)).toEqual([
    { value: '150.00' },
    { value: '100.25', description: 'Custas iniciais' },
    { description: 'Custas' },
  ]);
});

it('mais de 30 anexos no mesmo envio: explica o limite antes de enviar', async () => {
  const upload = vi.spyOn(api, 'upload').mockResolvedValue([] as never);
  mount('EXPENSE', undefined, { contactId: 'c1', contactLabel: 'Cliente Um' });
  await screen.findByLabelText('Valor linha 1');
  click('Adicionar linhas');
  for (const line of [1, 2]) {
    fireEvent.change(screen.getByLabelText(`Valor linha ${line}`), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText(`Descrição linha ${line}`), { target: { value: 'Custas' } });
    pick(
      Array.from({ length: 16 }, (_, i) => `${line}-${i}.pdf`),
      line - 1,
    );
  }
  click('Salvar');
  expect(await screen.findByText(/Envie até 30 arquivos por vez/)).toBeTruthy();
  expect(upload).not.toHaveBeenCalled();
});

it('a quantidade de linhas a adicionar sai no singular e no plural', async () => {
  mount('HONORARY');
  const count = await screen.findByLabelText('Quantidade de linhas');
  expect(screen.getByText('linha')).toBeTruthy();
  fireEvent.change(count, { target: { value: '3' } });
  expect(screen.getByText('linhas')).toBeTruthy();
});

it.each([
  ['HONORARY', honorary, 'Descrição linha 1', '/honoraries/h1'],
  ['HONORARY_SUCCESS', success, /^Descrição/, '/honoraries/h2'],
  ['EXPENSE', expense, 'Descrição linha 1', '/expenses/x1'],
] as const)('%s: a edição manda só o que a pessoa mudou', async (kind, record, label, path) => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  mount(kind, record);
  await loaded(label, record.description);
  fireEvent.change(screen.getByLabelText(label), { target: { value: 'Texto novo' } });
  click('Salvar');
  await waitFor(() => expect(put).toHaveBeenCalledWith(path, { description: 'Texto novo' }));
});
