import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { ContactChargesTab } from './ContactChargesTab';
import { LinkContactModal } from './LinkContactModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter>{node}</MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}
const payer = { name: 'Maria Pagadora', document: '52998224725', email: 'maria@teste.local' };

it('com dois contatos de mesmo CPF, oferece mesclar e vincula ao contato escolhido', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    payer,
    linked: null,
    duplicate: true,
    candidates: [
      { id: 'c1', name: 'Maria Souza', kind: 'PERSON', email: null },
      { id: 'c2', name: 'Maria S. Souza', kind: 'PERSON', email: 'maria@teste.local' },
    ],
  } as never);
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ contact: { id: 'c2', name: 'Maria S. Souza' }, linked: 3 } as never);
  const close = vi.fn();
  open(
    <LinkContactModal
      accountId="acc"
      charge={{ id: 'carnet:9', customerName: 'Maria Pagadora' }}
      onClose={close}
    />,
  );
  expect(await screen.findByText('2 contatos com este CPF')).toBeTruthy();
  expect(screen.getByText(/CPF 529\.982\.247-25/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Mesclar contatos' }).getAttribute('href')).toBe(
    '/app/contacts/merge?ids=c1,c2',
  );
  const confirm = screen.getByRole('button', { name: 'Vincular' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: 'Maria S. Souza · maria@teste.local' }));
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/financial/charges/carnet%3A9/contact', {
      accountId: 'acc',
      contactId: 'c2',
    }),
  );
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(await screen.findByText('Cobrança vinculada a Maria S. Souza.')).toBeTruthy();
});

it('sem contato com o CPF, cadastra o pagador com os dados da cobrança', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ payer, linked: null, duplicate: false, candidates: [] } as never);
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    contact: { id: 'novo', name: 'Maria Pagadora' },
    linked: 1,
    created: true,
  } as never);
  open(
    <LinkContactModal
      accountId="acc"
      charge={{ id: 'ext-1', customerName: 'Maria Pagadora' }}
      onClose={vi.fn()}
    />,
  );
  expect(await screen.findByText('Nenhum contato com o CPF 529.982.247-25')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cadastrar contato' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/financial/charges/ext-1/contact/new', { accountId: 'acc' }),
  );
});

it('a aba Cobranças do contato lista as cobranças de cada conta e avisa a conta que não respondeu', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    items: [
      {
        id: 'p1',
        kind: 'CHARGE',
        description: 'Honorários',
        billingTypeLabel: 'Pix',
        status: 'PENDING',
        statusLabel: 'Aguardando pagamento',
        group: 'PENDING',
        dueDate: '2026-12-01',
        dateCreated: '2026-11-10',
        value: '150.00',
        accountId: 'a1',
        accountName: 'Itaú',
      },
      {
        id: 'carnet:7',
        kind: 'CARNET',
        carnet: { id: '7', parcels: 3, paid: 1, nextDueDate: '2026-12-10' },
        description: 'Acordo',
        billingTypeLabel: 'Boleto',
        status: 'UP_TO_DATE',
        statusLabel: 'Em dia',
        group: 'PENDING',
        dueDate: '2026-12-10',
        dateCreated: '2026-11-01',
        value: '300.00',
        accountId: 'a2',
        accountName: 'Efí',
      },
    ],
    accounts: [
      { id: 'a1', name: 'Itaú', provider: 'ASAAS' },
      { id: 'a2', name: 'Efí', provider: 'EFI' },
      {
        id: 'a3',
        name: 'Inter',
        provider: 'ASAAS',
        error: 'Não foi possível consultar as cobranças desta conta agora.',
      },
    ],
  } as never);
  open(<ContactChargesTab contactId="c1" />);
  expect(await screen.findByText('Honorários')).toBeTruthy();
  expect(screen.getByText('Pix · Itaú')).toBeTruthy();
  expect(screen.getByText('Carnê · 1 de 3 pagas · Efí')).toBeTruthy();
  expect(screen.getByText('A conta Inter não respondeu')).toBeTruthy();
});
