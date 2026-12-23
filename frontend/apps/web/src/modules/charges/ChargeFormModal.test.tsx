import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { closeDocumentViewer, getCurrentDocument } from '@/components/document-viewer/viewerStore';
import { FULL_CAPABILITIES, type ChargeRow } from './api';
import { BulkChargeReview } from './BulkChargeActions';
import { ChargeFormModal } from './ChargeFormModal';

const clients: QueryClient[] = [];
const SETTINGS = {
  finePct: 2,
  interestPct: 1,
  discount: null as null | { value: number; type: string; dueDateLimitDays: number },
  instructions: null as string | null,
  notifyPayer: false,
  registerFees: true,
};
const EFI_CAPABILITIES = {
  ...FULL_CAPABILITIES,
  billingTypes: ['BOLETO', 'CREDIT_CARD', 'CARNET'],
  installmentBillingTypes: ['CARNET'],
  editableFields: ['dueDate'],
  fixedFine: false,
  postalService: false,
};
let provider: Record<string, unknown> | Error;
beforeEach(() => {
  provider = { provider: 'ASAAS', settings: SETTINGS, capabilities: FULL_CAPABILITIES };
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.endsWith('/charge-provider')) {
      if (provider instanceof Error) throw provider;
      return provider as never;
    }
    if (url === '/suggest') return [{ id: 'maria', label: 'Maria Souza' }] as never;
    if (url === '/contacts/maria')
      return { id: 'maria', name: 'Maria Souza', documents: { cpf: '52998224725' } } as never;
    return [] as never;
  });
});
afterEach(() => {
  cleanup();
  closeDocumentViewer();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const template = { billingType: 'BOLETO', value: '100.00', installmentCount: 1, description: 'Consulta' };
const row = (id: string, extra = {}) =>
  ({
    id,
    kind: 'CHARGE',
    customerName: `Cliente ${id}`,
    customerEmail: null,
    billingType: 'BOLETO',
    value: '100.00',
    dueDate: '2099-01-10',
    status: 'PENDING',
    editable: true,
    removable: true,
    printable: true,
    fine: null,
    interestPct: null,
    discount: null,
    description: 'Consulta',
    postalService: false,
    ...extra,
  }) as ChargeRow;

function open(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>{children}</FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const field = (id: string) => document.getElementById(id) as HTMLInputElement & HTMLSelectElement;
/** Espera os padrões da conta, escolhe o cliente e preenche o vencimento. */
async function fill() {
  await waitFor(() => expect(field('ch-interest').value).toBe('1,00'));
  fireEvent.click(field('ch-client'));
  fireEvent.click(await screen.findByRole('option', { name: 'Maria Souza' }));
  fireEvent.change(screen.getByLabelText('Vencimento'), { target: { value: '10/01/2099' } });
  fireEvent.blur(screen.getByLabelText('Vencimento'));
}
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Adicionar cobrança' }));
const keyOf = (call: unknown[]) =>
  (call[3] as { headers: Record<string, string> })?.headers['Idempotency-Key'];

it('253: tentar de novo depois de uma falha manda a mesma chave, e mudar os dados manda outra', async () => {
  const post = vi.spyOn(api, 'post').mockRejectedValue(new ApiError(502, 'UPSTREAM', 'Sem resposta'));
  open(<ChargeFormModal accountId="acc" template={template} onClose={vi.fn()} />);
  await fill();
  submit();
  submit();
  await waitFor(() => expect(screen.getByText('Sem resposta')).toBeTruthy());
  expect(post).toHaveBeenCalledTimes(1);
  submit();
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  const [first, second] = post.mock.calls.map(keyOf);
  expect(first).toMatch(/^[0-9a-f-]{36}$/);
  expect(second).toBe(first);
  fireEvent.change(field('ch-desc'), { target: { value: 'Outra consulta' } });
  await waitFor(() => {
    submit();
    expect(post).toHaveBeenCalledTimes(3);
  });
  expect(keyOf(post.mock.calls[2])).not.toBe(first);
});

it('02-2-27: sem as configurações da conta, avisa e não emite com juros e multa zerados', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  provider = new ApiError(500, 'INTERNAL', 'Falhou');
  open(<ChargeFormModal accountId="acc" template={template} onClose={vi.fn()} />);
  expect(
    await screen.findByText(/Não foi possível carregar as configurações de cobrança da conta/),
  ).toBeTruthy();
  const button = screen.getByRole('button', { name: 'Adicionar cobrança' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  provider = { provider: 'ASAAS', settings: SETTINGS, capabilities: FULL_CAPABILITIES };
  fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
  await fill();
  submit();
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[0][1]).toMatchObject({ interestPct: 1, fine: { value: 2 } });
});

it('02-T2-38: o prazo de desconto da conta fora da lista aparece e é o que vai', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  provider = {
    provider: 'ASAAS',
    settings: { ...SETTINGS, discount: { value: 5, type: 'PERCENTAGE', dueDateLimitDays: 4 } },
    capabilities: FULL_CAPABILITIES,
  };
  open(<ChargeFormModal accountId="acc" template={template} onClose={vi.fn()} />);
  await fill();
  expect(field('ch-disc-days').value).toBe('4');
  expect(field('ch-disc-days').selectedOptions[0].textContent).toBe('Até 4 dias antes do vencimento');
  fireEvent.change(field('ch-disc-days'), { target: { value: '0' } });
  expect([...field('ch-disc-days').options].map((option) => option.value)).toContain('4');
  submit();
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0][1]).toMatchObject({ discount: { value: 5, dueDateLimitDays: 0 } });
});

it('02-1b-20: link de cartão da Efí não oferece nem envia juros e multa', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  provider = { provider: 'EFI', settings: SETTINGS, capabilities: EFI_CAPABILITIES };
  open(<ChargeFormModal accountId="acc" template={template} onClose={vi.fn()} />);
  await fill();
  fireEvent.change(field('ch-type'), { target: { value: 'CREDIT_CARD' } });
  expect(field('ch-interest')).toBeNull();
  expect(field('ch-fine')).toBeNull();
  expect(
    screen.getByText('O link de pagamento não cobra juros nem multa: ele expira no vencimento.'),
  ).toBeTruthy();
  submit();
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0][1]).toMatchObject({ interestPct: 0, fine: { type: 'PERCENTAGE', value: 0 } });
  // Voltar ao boleto traz de volta os padrões da conta.
  fireEvent.change(field('ch-type'), { target: { value: 'BOLETO' } });
  expect(field('ch-interest').value).toBe('1,00');
});

it('02-1b-20: no Asaas o cartão continua com juros e multa', async () => {
  open(
    <ChargeFormModal
      accountId="acc"
      template={{ ...template, billingType: 'CREDIT_CARD' }}
      onClose={vi.fn()}
    />,
  );
  await fill();
  expect(field('ch-interest')).toBeTruthy();
});

it('02-T2-21: ao editar, não promete que o cliente recebe a cobrança atualizada', async () => {
  const { unmount } = open(<ChargeFormModal accountId="acc" charge={row('a')} onClose={vi.fn()} />);
  expect(
    await screen.findByText(
      'O Orvya não avisa o cliente desta alteração. Envie a ele a cobrança atualizada.',
    ),
  ).toBeTruthy();
  expect(screen.queryByText('O cliente recebe a cobrança atualizada.')).toBeNull();
  unmount();
  provider = {
    provider: 'ASAAS',
    settings: { ...SETTINGS, notifyPayer: true },
    capabilities: FULL_CAPABILITIES,
  };
  open(<ChargeFormModal accountId="acc" charge={row('a')} onClose={vi.fn()} />);
  expect(await screen.findByText(/^O Asaas envia notificações ao cliente, conforme/)).toBeTruthy();
});

it('265.d: avisa que as instruções da conta entram na cobrança', async () => {
  provider = {
    provider: 'ASAAS',
    settings: { ...SETTINGS, instructions: 'Não receber após 30 dias.' },
    capabilities: FULL_CAPABILITIES,
  };
  open(<ChargeFormModal accountId="acc" template={template} onClose={vi.fn()} />);
  expect(await screen.findByText('Impressa no boleto, seguida das instruções da conta.')).toBeTruthy();
});

it('02-2-28: replicar em lote abre no fim os boletos marcados para imprimir', async () => {
  provider = { provider: 'EFI', settings: SETTINGS, capabilities: EFI_CAPABILITIES };
  // A emissão de um carnê devolve a 1ª parcela; o PDF precisa das demais.
  let n = 0;
  vi.spyOn(api, 'post').mockImplementation(async () => row(`parcela${++n}`, { installment: `c${n}` }) as never);
  const onClose = vi.fn();
  open(
    <BulkChargeReview
      accountId="acc"
      rows={['a', 'b', 'c'].map((id) => row(id, { kind: 'CARNET', carnet: { id, parcels: 2 } }))}
      mode="REPLICATE"
      onProcessed={vi.fn()}
      onClose={onClose}
    />,
  );
  for (const [i, print] of [true, false, true].entries()) {
    await screen.findByText(new RegExp(`^${i + 1} de 3`));
    await fill1a();
    if (print) fireEvent.click(screen.getByRole('checkbox', { name: 'Imprimir depois de emitir' }));
    expect(getCurrentDocument()).toBeNull();
    submit();
  }
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(getCurrentDocument()).toMatchObject({
    name: 'boletos.pdf',
    tabUrl: '/api/v1/financial/charges/boletos?accountId=acc&ids=carnet%3Ac1%2Ccarnet%3Ac3',
  });
});

async function fill1a() {
  await waitFor(() => expect(field('ch-interest').value).toBe('1,00'));
  fireEvent.click(field('ch-client'));
  fireEvent.click(await screen.findByRole('option', { name: 'Maria Souza' }));
  fireEvent.change(screen.getByLabelText('Vencimento da 1ª parcela'), { target: { value: '10/01/2099' } });
  fireEvent.blur(screen.getByLabelText('Vencimento da 1ª parcela'));
}

it('265.e: o aviso da emissão (texto cortado, prazo recusado) aparece para quem emitiu', async () => {
  vi.spyOn(api, 'post').mockResolvedValue(
    row('p1', { notice: 'A mensagem do carnê aceita até 80 letras: o texto saiu cortado.' }) as never,
  );
  open(<ChargeFormModal accountId="acc" template={template} onClose={vi.fn()} />);
  await fill();
  submit();
  expect(await screen.findByText('Cobrança criada.')).toBeTruthy();
  expect(await screen.findByText(/até 80 letras/)).toBeTruthy();
});
