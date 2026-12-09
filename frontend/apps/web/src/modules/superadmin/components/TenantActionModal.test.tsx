import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { routes } from '../routes';
import { date } from '@/lib/format';
import { TenantActionModal, type TenantDetail, type TenantModal } from './TenantActionModal';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

/** O endereço antigo da lista continua levando à lista de escritórios em Contas e usuários. */
const legacyList = routes.find((route) => route.path === 'tenants')!.element;

function Offices() {
  const location = useLocation();
  return (
    <p>
      Lista de escritórios em {location.pathname}
      {location.search}
    </p>
  );
}

function renderModal(modal: TenantModal, tenant: TenantDetail, onClose = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/superadmin/accounts/offices/office']}>
          <Routes>
            <Route
              path="/superadmin/accounts/offices/office"
              element={<TenantActionModal t={tenant} modal={modal} onClose={onClose} />}
            />
            <Route path="/superadmin/tenants" element={legacyList} />
            <Route path="/superadmin/accounts" element={<Offices />} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

it('confirma exclusão definitiva e só volta à lista depois que a API concluir', async () => {
  let finish!: (value: { purgedAt: string }) => void;
  const request = vi.spyOn(api, 'del').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve as typeof finish;
      }),
  );
  const tenant = { id: 'office', name: 'Silva Advocacia', recentExport: null } as TenantDetail;
  const onClose = renderModal('delete', tenant);
  expect(screen.getByText('apagados definitivamente agora')).toBeTruthy();
  const button = screen.getByRole('button', { name: 'Excluir escritório' });
  expect(button).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), {
    target: { value: 'Encerramento do contrato' },
  });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Excluir sem exportação prévia' }));
  fireEvent.change(screen.getByRole('textbox', { name: /Digite/ }), { target: { value: tenant.name } });
  fireEvent.click(button);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/superadmin/tenants/office', {
      confirmName: tenant.name,
      reason: 'Encerramento do contrato',
      skipExport: true,
    }),
  );
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByText(/Lista de escritórios/)).toBeNull();
  finish({ purgedAt: new Date().toISOString() });
  await screen.findByText('Lista de escritórios em /superadmin/accounts');
  expect(onClose).toHaveBeenCalledOnce();
  await screen.findByText('Escritório excluído definitivamente.');
});

it('oferece uma nova exportação quando o ZIP exibido vence', () => {
  const now = Date.now();
  const tenant = {
    id: 'office',
    name: 'Silva Advocacia',
    recentExport: {
      id: 'zip',
      finishedAt: new Date(now - 60_000).toISOString(),
      expiresAt: new Date(now - 1).toISOString(),
    },
  } as TenantDetail;
  renderModal('delete', tenant);
  expect(screen.queryByRole('button', { name: 'Baixar' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Exportar antes' })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'Excluir sem exportação prévia' })).toBeTruthy();
});

it('edita os dados do escritório na gaveta e mostra o erro do identificador já usado', async () => {
  const patch = vi
    .spyOn(api, 'patch')
    .mockRejectedValueOnce(new ApiError(409, 'SLUG_TAKEN', 'Identificador em uso'))
    .mockResolvedValue({});
  const tenant = {
    id: 'office',
    name: 'Silva Advocacia',
    slug: 'silva',
    document: null,
    oabNumber: null,
    ccm: null,
    email: 'contato@silva.example.test',
    phone: null,
    website: null,
    address: { city: 'Campinas' },
    timezone: 'America/Sao_Paulo',
  } as unknown as TenantDetail;
  const onClose = renderModal('edit', tenant);
  const drawer = screen.getByRole('dialog', { name: 'Editar escritório' });
  expect(within(drawer).getByRole('textbox', { name: /^Cidade/ })).toHaveProperty('value', 'Campinas');
  fireEvent.change(within(drawer).getByRole('textbox', { name: /^Identificador dos links/ }), {
    target: { value: 'silva-adv' },
  });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  expect(await within(drawer).findByText('Este identificador já está em uso.')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.change(within(drawer).getByRole('textbox', { name: /^Identificador dos links/ }), {
    target: { value: 'silva-advocacia' },
  });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(patch).toHaveBeenLastCalledWith(
    '/superadmin/tenants/office',
    expect.objectContaining({
      name: 'Silva Advocacia',
      slug: 'silva-advocacia',
      email: 'contato@silva.example.test',
      address: { city: 'Campinas' },
    }),
  );
});

const DAY = 86_400_000;
const inTrial = (endsInDays: number) =>
  ({
    id: 'office',
    name: 'Silva Advocacia',
    status: 'TRIAL',
    suspendedReason: null,
    trialEndsAt: new Date(Date.now() + endsInDays * DAY).toISOString(),
    subscription: { plan: { name: 'Profissional', code: 'PROFISSIONAL' }, cycle: 'MONTHLY' },
  }) as unknown as TenantDetail;

it('estende o teste grátis em andamento somando os dias ao fim atual', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const tenant = inTrial(3);
  const onClose = renderModal('trial', tenant);
  const dialog = screen.getByRole('dialog', { name: 'Estender teste grátis · Silva Advocacia' });
  expect(within(dialog).getByText(/^Em andamento até .* \(3 dias\)$/)).toBeTruthy();
  expect(within(dialog).getByText('Profissional')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('radio', { name: '15 dias' }));
  expect(within(dialog).getByRole('status').textContent).toBe(
    `Novo fim do teste: ${date(new Date(new Date(tenant.trialEndsAt!).getTime() + 15 * DAY).toISOString())}.`,
  );
  expect(within(dialog).getByRole('button', { name: 'Encerrar teste agora' })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Estender teste' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/superadmin/tenants/office/trial-extension', {
      days: 15,
      reason: null,
    }),
  );
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(await screen.findByText('Teste grátis estendido.')).toBeTruthy();
});

it('renova o teste grátis encerrado contando os dias a partir de hoje', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  renderModal('trial', inTrial(-2));
  const dialog = screen.getByRole('dialog', { name: 'Renovar teste grátis · Silva Advocacia' });
  expect(within(dialog).getByText(/^Encerrado em /)).toBeTruthy();
  expect(within(dialog).queryByRole('button', { name: 'Encerrar teste agora' })).toBeNull();
  expect(within(dialog).getByRole('radiogroup', { name: 'Dias do novo teste' })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Outro' }));
  const days = within(dialog).getByLabelText(/Quantos dias/);
  fireEvent.change(days, { target: { value: '120' } });
  expect(within(dialog).getByText('Informe de 1 a 90 dias.')).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: 'Renovar teste' })).toHaveProperty('disabled', true);
  fireEvent.change(days, { target: { value: '45' } });
  expect(within(dialog).getByRole('status').textContent).toBe(
    `Novo fim do teste: ${date(new Date(Date.now() + 45 * DAY).toISOString())} — o escritório volta a usar normalmente.`,
  );
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Motivo' }), {
    target: { value: 'Pedido do cliente' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Renovar teste' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/superadmin/tenants/office/trial-extension', {
      days: 45,
      reason: 'Pedido do cliente',
    }),
  );
  expect(await screen.findByText('Teste grátis renovado.')).toBeTruthy();
});

it('renova também o escritório suspenso pelo fim do teste grátis', () => {
  renderModal('trial', {
    ...inTrial(-10),
    status: 'SUSPENDED',
    suspendedReason: 'TRIAL_EXPIRED',
  } as TenantDetail);
  const dialog = screen.getByRole('dialog', { name: 'Renovar teste grátis · Silva Advocacia' });
  expect(within(dialog).getByRole('status').textContent).toBe(
    `Novo fim do teste: ${date(new Date(Date.now() + 7 * DAY).toISOString())} — o escritório volta a usar normalmente.`,
  );
});
