import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import MatterSubFormModal, { MovementModal } from './MatterSubFormModal';
import type { Movement } from './types';

const auth = vi.hoisted(() => ({
  plan: null as null | { limits: { monitoredLawsuits: number }; usage: { monitoredLawsuits: number } },
}));

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({
    user: { id: 'u1', name: 'Pessoa Teste' },
    membership: { profile: 'COORDINATOR' },
    plan: auth.plan,
    features: {},
  }),
  useRefreshMe: () => vi.fn(),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  auth.plan = null;
});

const movement = (shareWithClient: boolean): Movement => ({
  id: 'mv1',
  matterId: 'm1',
  instanceId: null,
  source: 'MANUAL',
  occurredAt: '2026-11-10T15:00:00.000Z',
  contentHtml: '<p>Sentença publicada</p>',
  responsibleId: 'u1',
  responsibleName: 'Pessoa Teste',
  createdByName: 'Pessoa Teste',
  shareWithClient,
  permissions: { canEdit: true, canDelete: true },
});

function edit(m: Movement) {
  vi.spyOn(api, 'get').mockResolvedValue([
    {
      userId: 'u1',
      name: 'Pessoa Teste',
      email: 'p@teste.local',
      profile: 'COORDINATOR',
      isAdmin: true,
      status: 'ACTIVE',
    },
  ] as never);
  const put = vi
    .spyOn(api, 'put')
    .mockImplementation(async (_path, body) => ({ ...m, ...(body as object) }) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MovementModal matterId="m1" matterLabel="Processo" movement={m} onClose={onClose} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { put, onClose };
}

it('editar mantém o andamento compartilhado com o cliente', async () => {
  const { put, onClose } = edit(movement(true));
  expect(
    (await screen.findByRole('checkbox', { name: 'Compartilhar com o cliente no portal' })).getAttribute(
      'aria-checked',
    ),
  ).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/matters/m1/movements/mv1',
      expect.objectContaining({ shareWithClient: true }),
    ),
  );
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

it('compartilha um andamento manual com o cliente', async () => {
  const { put } = edit(movement(false));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Compartilhar com o cliente no portal' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/matters/m1/movements/mv1',
      expect.objectContaining({ shareWithClient: true }),
    ),
  );
});

it('o recurso nomeia os campos pelo rótulo visível, explica o vínculo no texto do modal e mostra um só ícone no aviso', async () => {
  auth.plan = { limits: { monitoredLawsuits: 5 }, usage: { monitoredLawsuits: 1 } };
  vi.spyOn(api, 'get').mockResolvedValue({ root: { instance: 'FIRST' }, items: [] } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MatterSubFormModal kind="APPEAL" context={{ matterId: 'm1' }} onClose={vi.fn()} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  // O nome do diálogo é só o título; a explicação é o texto de apoio ligado a ele.
  const dialog = await screen.findByRole('dialog', { name: 'Adicionar recurso' });
  const description = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');
  expect(description?.textContent).toContain('vinculado ao processo principal');
  // O nome acessível contém o rótulo visível (WCAG 2.5.3).
  expect(within(dialog).getByRole('combobox', { name: 'Monitoramento' })).toBeTruthy();
  expect(within(dialog).getByRole('combobox', { name: 'Tipo de pesquisa' })).toBeTruthy();
  // O aviso informativo traz o ícone do próprio Banner, sem um segundo ícone no texto.
  const note = within(dialog).getByRole('note');
  expect(note.textContent).toContain('A consulta não consome vagas.');
  expect(note.querySelectorAll('[data-symbol]')).toHaveLength(1);
});
