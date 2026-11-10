import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { TenantActionModal, type TenantDetail } from './TenantActionModal';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('confirma exclusão definitiva e só volta à lista depois que a API concluir', async () => {
  let finish!: (value: { purgedAt: string }) => void;
  const request = vi.spyOn(api, 'del').mockImplementation(() => new Promise(resolve => { finish = resolve as typeof finish; }));
  const onClose = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tenant = { id: 'office', name: 'Silva Advocacia', lastExport: null } as TenantDetail;
  render(<QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={['/superadmin/tenants/office']}><Routes>
    <Route path="/superadmin/tenants/office" element={<TenantActionModal t={tenant} modal="delete" onClose={onClose} />} />
    <Route path="/superadmin/tenants" element={<p>Lista de escritórios</p>} />
  </Routes></MemoryRouter></FeedbackProvider></QueryClientProvider>);
  expect(screen.getByText('apagados definitivamente agora')).toBeTruthy();
  const button = screen.getByRole('button', { name: 'Excluir escritório' });
  expect(button).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'Encerramento do contrato' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Excluir sem exportação prévia' }));
  fireEvent.change(screen.getByRole('textbox', { name: /Digite/ }), { target: { value: tenant.name } });
  fireEvent.click(button);
  await waitFor(() => expect(request).toHaveBeenCalledWith('/superadmin/tenants/office', { confirmName: tenant.name, reason: 'Encerramento do contrato', skipExport: true }));
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByText('Lista de escritórios')).toBeNull();
  finish({ purgedAt: new Date().toISOString() });
  await screen.findByText('Lista de escritórios');
  expect(onClose).toHaveBeenCalledOnce();
  await screen.findByText('Escritório excluído definitivamente.');
  client.clear();
});
