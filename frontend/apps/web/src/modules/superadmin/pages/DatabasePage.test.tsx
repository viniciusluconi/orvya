import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import type { DatabaseConnectionView, DatabaseOverview } from '@orvya/shared';
import { api } from '@/lib/api';
import DatabasePage from './DatabasePage';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { platformRole: auth.role, platformAreas: ['OPERATIONS'] } }) }));
const connection: DatabaseConnectionView = { id: 'rds-1', name: 'Produção RDS', engine: 'RDS_POSTGRES', host: 'db.test.rds.amazonaws.com', port: 5432, database: 'orvya', sslMode: 'verify-full', appUser: 'orvya_app', adminUser: 'orvya_admin', ownerUser: 'owner', hasAppPassword: true, hasAdminPassword: true, hasOwnerPassword: true, hasCaCertificate: true, active: false, updatedAt: '2026-11-01T12:00:00Z', lastTest: null };
const overview = (): DatabaseOverview => ({ current: { name: 'Banco atual', host: 'current.test', port: 5432, database: 'orvya', engine: 'POSTGRES', sslMode: 'require', connectionId: null }, connections: [connection], operation: null, capabilities: { persistentControl: true, canTransfer: true, canCopy: true, reason: null } });
function renderPage(data = overview()) {
  vi.spyOn(api, 'get').mockResolvedValue(data);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><DatabasePage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return client;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); auth.role = 'SUPER_ADMIN'; });

describe('Banco de dados no painel', () => {
  it('mostra o banco em uso e explica a diferença entre cadastro e instância AWS', async () => {
    const client = renderPage();
    expect(await screen.findByText('Banco atual')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Banco de dados' })).toBeTruthy();
    expect(screen.getByText(/não exclui o banco nem altera senhas na AWS/)).toBeTruthy();
    client.clear();
  });

  it('exige backup e confirmação do destino antes de iniciar a transferência', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({});
    const client = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Migrar ou usar este banco' }));
    const dialog = screen.getByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Iniciar transferência' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Digite Produção RDS para confirmar o destino'), { target: { value: 'Produção RDS' } });
    expect(submit.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox'));
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/database/connections/rds-1/transfer', { mode: 'COPY_AND_SWITCH', confirmName: 'Produção RDS', backupConfirmed: true }));
    client.clear();
  });

  it('acompanha a transferência agendada no mesmo aviso até a conclusão', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ id: 'op-1' });
    const client = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Migrar ou usar este banco' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Digite Produção RDS para confirmar o destino'), { target: { value: 'Produção RDS' } });
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Iniciar transferência' }));
    await screen.findByText('Operação agendada. Aguardando o início…');
    const done = { ...overview(), operation: { id: 'op-1', targetId: 'rds-1', targetName: 'Produção RDS', mode: 'COPY_AND_SWITCH', status: 'DONE', message: 'Troca concluída.', startedAt: '2026-11-01T12:00:00Z' } } as never;
    vi.mocked(api.get).mockResolvedValue(done);
    await act(async () => { client.setQueryData(['sa', 'database'], done); });
    await waitFor(() => expect(document.querySelector('[data-sonner-toast][data-type="success"]')?.textContent).toContain('Troca de banco concluída.'));
    expect(document.querySelector('[data-sonner-toast][data-type="loading"]')).toBeNull();
    client.clear();
  });

  it('não permite excluir nem remover credenciais do banco em uso', async () => {
    const client = renderPage({ ...overview(), connections: [{ ...connection, active: true }] });
    await screen.findByText('Produção RDS');
    expect(screen.queryByRole('button', { name: 'Excluir cadastro' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remover credenciais' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Aplicar conexão salva' })).toBeTruthy();
    client.clear();
  });

  it('suporte consulta as conexões sem receber ações de alteração ou teste', async () => {
    auth.role = 'SUPPORT';
    const client = renderPage(); await screen.findByText('Produção RDS');
    for (const name of ['Adicionar conexão', 'Testar conexão', 'Editar conexão e credenciais', 'Excluir cadastro', 'Migrar ou usar este banco']) expect(screen.queryByRole('button', { name })).toBeNull();
    client.clear();
  });

  it('bloqueia a transferência quando falta coordenação e permite cadastrar e testar', async () => {
    const client = renderPage({ ...overview(), capabilities: { persistentControl: false, canTransfer: false, canCopy: false, reason: 'Configure o volume persistente compartilhado.' } });
    await screen.findByText('Configure o volume persistente compartilhado. Você pode cadastrar e testar conexões enquanto isso.');
    expect((screen.getByRole('button', { name: 'Migrar ou usar este banco' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Testar conexão' }) as HTMLButtonElement).disabled).toBe(false);
    client.clear();
  });
});
