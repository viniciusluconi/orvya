import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { routes } from '../routes';
import { TenantActionModal, type TenantDetail } from './TenantActionModal';

const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks(); });

/** O endereço antigo da lista continua levando à lista de escritórios em Contas e usuários. */
const legacyList = routes.find(route => route.path === 'tenants')!.element;

function Offices() {
  const location = useLocation();
  return <p>Lista de escritórios em {location.pathname}{location.search}</p>;
}

function renderModal(modal: 'delete' | 'edit', tenant: TenantDetail, onClose = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={['/superadmin/accounts/offices/office']}><Routes>
    <Route path="/superadmin/accounts/offices/office" element={<TenantActionModal t={tenant} modal={modal} onClose={onClose} />} />
    <Route path="/superadmin/tenants" element={legacyList} />
    <Route path="/superadmin/accounts" element={<Offices />} />
  </Routes></MemoryRouter></FeedbackProvider></QueryClientProvider>);
  return onClose;
}

it('confirma exclusão definitiva e só volta à lista depois que a API concluir', async () => {
  let finish!: (value: { purgedAt: string }) => void;
  const request = vi.spyOn(api, 'del').mockImplementation(() => new Promise(resolve => { finish = resolve as typeof finish; }));
  const tenant = { id: 'office', name: 'Silva Advocacia', lastExport: null } as TenantDetail;
  const onClose = renderModal('delete', tenant);
  expect(screen.getByText('apagados definitivamente agora')).toBeTruthy();
  const button = screen.getByRole('button', { name: 'Excluir escritório' });
  expect(button).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'Encerramento do contrato' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Excluir sem exportação prévia' }));
  fireEvent.change(screen.getByRole('textbox', { name: /Digite/ }), { target: { value: tenant.name } });
  fireEvent.click(button);
  await waitFor(() => expect(request).toHaveBeenCalledWith('/superadmin/tenants/office', { confirmName: tenant.name, reason: 'Encerramento do contrato', skipExport: true }));
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByText(/Lista de escritórios/)).toBeNull();
  finish({ purgedAt: new Date().toISOString() });
  await screen.findByText('Lista de escritórios em /superadmin/accounts');
  expect(onClose).toHaveBeenCalledOnce();
  await screen.findByText('Escritório excluído definitivamente.');
});

it('edita os dados do escritório na gaveta e mostra o erro do identificador já usado', async () => {
  const patch = vi.spyOn(api, 'patch').mockRejectedValueOnce(new ApiError(409, 'SLUG_TAKEN', 'Identificador em uso')).mockResolvedValue({});
  const tenant = { id: 'office', name: 'Silva Advocacia', slug: 'silva', document: null, oabNumber: null, ccm: null, email: 'contato@silva.example.test', phone: null, website: null, address: { city: 'Campinas' }, timezone: 'America/Sao_Paulo' } as unknown as TenantDetail;
  const onClose = renderModal('edit', tenant);
  const drawer = screen.getByRole('dialog', { name: 'Editar escritório' });
  expect(within(drawer).getByRole('textbox', { name: /^Cidade/ })).toHaveProperty('value', 'Campinas');
  fireEvent.change(within(drawer).getByRole('textbox', { name: /^Identificador dos links/ }), { target: { value: 'silva-adv' } });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  expect(await within(drawer).findByText('Este identificador já está em uso.')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.change(within(drawer).getByRole('textbox', { name: /^Identificador dos links/ }), { target: { value: 'silva-advocacia' } });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(patch).toHaveBeenLastCalledWith('/superadmin/tenants/office', expect.objectContaining({ name: 'Silva Advocacia', slug: 'silva-advocacia', email: 'contato@silva.example.test', address: { city: 'Campinas' } }));
});
