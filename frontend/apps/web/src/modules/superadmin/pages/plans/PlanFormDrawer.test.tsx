import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { PlanFormDrawer } from './PlanFormDrawer';

vi.mock('@/lib/auth', () => ({
  ME_KEY: ['auth', 'me'],
  useMe: () => ({
    user: { id: 'actor', platformRole: 'SUPER_ADMIN', platformAreas: [], isPrimarySuperAdmin: true },
    memberships: [],
  }),
}));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const created = {
  id: 'plan1',
  code: 'TESTE',
  name: 'Plano de teste',
  description: null,
  audience: null,
  highlightTag: null,
  isPublic: true,
  isActive: true,
  trialDays: 10,
  maxUsers: 1,
  monitoredLawsuits: 0,
  publicationNames: 0,
  sortOrder: 0,
  everSubscribed: false,
  features: {},
  prices: [{ cycle: 'MONTHLY', value: '199.00', promoValue: null }],
  addons: [],
  subscribers: 0,
};

function renderDrawer(planId = 'new') {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) => (path === `/superadmin/plans/${planId}` ? created : []) as never,
  );
  const onClose = vi.fn();
  const onCreated = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/superadmin/plans?edit=${planId}`]}>
        <FeedbackProvider>
          <PlanFormDrawer planId={planId} onClose={onClose} onCreated={onCreated} />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onClose, onCreated };
}

function renderNew() {
  const handlers = renderDrawer();
  expect(screen.getByRole('dialog', { name: 'Novo plano' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^Nome\s*\*?$/), { target: { value: 'Plano de teste' } });
  return handlers;
}

describe('cadastro de planos na gaveta', () => {
  it('salva a promoção manual de cada ciclo com o encerramento em Brasília', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(created);
    const { onCreated } = renderNew();
    fireEvent.change(screen.getByLabelText('Preço mensal', { exact: true }), { target: { value: '199,00' } });
    fireEvent.change(screen.getByLabelText('Preço anual', { exact: true }), { target: { value: '1990,00' } });
    fireEvent.change(screen.getByLabelText('Preço promocional mensal', { exact: true }), {
      target: { value: '159,20' },
    });
    fireEvent.change(screen.getByLabelText('Preço promocional anual', { exact: true }), {
      target: { value: '995,00' },
    });
    fireEvent.change(document.getElementById('pl-monthly-until')!, { target: { value: '2027-02-28' } });
    fireEvent.change(document.getElementById('pl-yearly-until')!, { target: { value: '2027-02-28' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('plan1'));
    expect(post).toHaveBeenCalledWith(
      '/superadmin/plans',
      expect.objectContaining({
        prices: [
          {
            cycle: 'MONTHLY',
            value: '199.00',
            promoValue: '159.20',
            promoEndsAt: '2027-03-01T03:00:00.000Z',
          },
          {
            cycle: 'YEARLY',
            value: '1990.00',
            promoValue: '995.00',
            promoEndsAt: '2027-03-01T03:00:00.000Z',
          },
        ],
      }),
    );
  });

  it('cria o plano no formulário comercial sem inventar identificador', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(created);
    const { onCreated } = renderNew();
    fireEvent.change(screen.getByLabelText('Preço mensal', { exact: true }), { target: { value: '199,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('plan1'));
    expect(post).toHaveBeenCalledWith(
      '/superadmin/plans',
      expect.objectContaining({
        code: undefined,
        name: 'Plano de teste',
        prices: [{ cycle: 'MONTHLY', value: '199.00', promoValue: null }],
      }),
    );
  });

  it('permite cadastrar depois de corrigir a falta de preço', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(created);
    const { onCreated } = renderNew();
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await screen.findByText('Informe ao menos um preço.');
    expect(post).not.toHaveBeenCalled();
    // Reenviar sem corrigir continua sujeito à validação completa.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    });
    expect(screen.getByText('Informe ao menos um preço.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Preço mensal', { exact: true }), { target: { value: '199,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('plan1'));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each(['mensal', 'anual'])(
    'permite reenviar depois de corrigir um erro de preço %s retornado pela API',
    async (cycle) => {
      const post = vi
        .spyOn(api, 'post')
        .mockRejectedValueOnce(
          new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
            fieldErrors: [
              { path: 'prices.0.promoValue', message: 'O preço promocional deve ser menor que o preço.' },
            ],
          }),
        )
        .mockResolvedValue(created);
      const { onCreated } = renderNew();
      fireEvent.change(screen.getByLabelText(`Preço ${cycle}`, { exact: true }), {
        target: { value: '199,00' },
      });
      fireEvent.click(screen.getByText('Habilitar ou editar promoção'));
      fireEvent.change(screen.getByLabelText(`Preço promocional ${cycle}`, { exact: true }), {
        target: { value: '299,00' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
      await screen.findByText('O preço promocional deve ser menor que o preço.');
      expect(
        screen.getByLabelText(`Preço promocional ${cycle}`, { exact: true }).getAttribute('aria-invalid'),
      ).toBe('true');
      expect(onCreated).not.toHaveBeenCalled();
      fireEvent.change(screen.getByLabelText(`Preço promocional ${cycle}`, { exact: true }), {
        target: { value: '99,00' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith('plan1'));
      expect(post).toHaveBeenCalledTimes(2);
    },
  );

  it('pede confirmação antes de descartar o que foi digitado', async () => {
    const { onClose } = renderNew();
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Novo plano' })).getByRole('button', { name: 'Cancelar' }),
    );
    const confirm = await screen.findByRole('dialog', { name: 'Descartar alterações?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Continuar editando' }));
    await screen.findByRole('dialog', { name: 'Novo plano' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Nome\s*\*?$/)).toHaveProperty('value', 'Plano de teste');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Descartar alterações?' })).getByRole('button', {
        name: 'Descartar alterações',
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('edita um plano existente na mesma gaveta, sem criar outro', async () => {
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ ...created, name: 'Plano renomeado' });
    const post = vi.spyOn(api, 'post');
    const { onCreated } = renderDrawer('plan1');
    const dialog = await screen.findByRole('dialog', { name: 'Editar plano · Plano de teste' });
    expect(within(dialog).getByText('0 assinante(s) ativo(s)')).toBeTruthy();
    const name = await within(dialog).findByLabelText(/^Nome\s*\*?$/);
    await waitFor(() => expect(name).toHaveProperty('value', 'Plano de teste'));
    fireEvent.change(name, { target: { value: 'Plano renomeado' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        '/superadmin/plans/plan1',
        expect.objectContaining({ name: 'Plano renomeado', applyPriceToExisting: false }),
      ),
    );
    expect(post).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
  });
});
