import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import WelcomeOabHost from './WelcomeOabHost';

const auth = vi.hoisted(() => ({ pending: true, refresh: vi.fn() }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'user', welcomeOabPending: auth.pending }, tenant: { id: 'office', readOnly: false }, impersonation: null }),
  usePerms: () => ({ can: () => true, feature: () => true }),
  useRefreshMe: () => auth.refresh,
}));
const clients: QueryClient[] = [];
beforeEach(() => {
  auth.pending = true; auth.refresh.mockReset();
  localStorage.clear();
  vi.spyOn(api, 'get').mockResolvedValue({ search: null });
});
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });
function open(entry = '/app/workspace') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><FeedbackProvider><WelcomeOabHost /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}
it('com a OAB vinda da busca pública do site, importa logo depois do cadastro sem pedir de novo', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'search' } as never);
  open('/app/workspace?oab=123456&uf=pr');
  await waitFor(() => expect(post).toHaveBeenCalledWith('/lawsuit-monitors/welcome-oab', { oabNumber: '123456', oabUf: 'PR' }));
  expect(post).toHaveBeenCalledTimes(1);
});
it('permite adiar sem iniciar busca e oferece retomada enquanto a etapa está pendente', async () => {
  const post = vi.spyOn(api, 'post');
  open();
  await screen.findByRole('dialog', { name: 'Bem-vindo ao Orvya!' });
  fireEvent.click(screen.getByRole('button', { name: 'Agora não / Não possuo OAB' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Buscar meus processos pela OAB' }));
  await screen.findByRole('dialog', { name: 'Bem-vindo ao Orvya!' });
});
it('valida OAB e UF, inicia a busca padrão e libera a interface com progresso', async () => {
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    auth.pending = false;
    vi.mocked(api.get).mockResolvedValue({ search: { id: 'search', status: 'RUNNING', pending: true, found: 2, imported: 1, failed: 0 } });
    return { id: 'search' };
  });
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Buscar meus processos' }));
  await screen.findByText('Selecione o estado.');
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Número da OAB/), { target: { value: '123.456a' } });
  fireEvent.change(screen.getByLabelText(/Estado \(UF\)/), { target: { value: 'SP' } });
  fireEvent.click(screen.getByRole('button', { name: 'Buscar meus processos' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/lawsuit-monitors/welcome-oab', { oabNumber: '123456A', oabUf: 'SP' }));
  await screen.findByText('1 adicionado(s) · 2 encontrado(s)');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(/vagas de monitoramento/)).toBeNull();
  expect(screen.getByRole('link', { name: 'Ver resultados' }).getAttribute('href')).toContain('search=search');
});
it('conta os processos monitorados e avisa quando as vagas do plano acabam', async () => {
  auth.pending = false;
  vi.mocked(api.get).mockResolvedValue({ search: { id: 'search', status: 'RUNNING', pending: true, found: 5, imported: 3, monitored: 2, monitoringFull: true, failed: 0 } });
  open();
  await screen.findByText('3 adicionado(s) · 5 encontrado(s) · 2 monitorado(s)');
  expect(screen.getByText('Não há mais vagas de monitoramento no plano. Os demais processos ficam sem monitoramento.')).toBeTruthy();
});
it('não reapresenta o modal depois que a etapa já foi concluída', async () => {
  auth.pending = false;
  open();
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Buscar meus processos pela OAB' })).toBeNull();
});
it('mantém o progresso oculto após recarregar, mas apresenta uma falha posterior', async () => {
  auth.pending = false;
  const search = { id: 'search', pending: false, found: 2, imported: 2, failed: 0 };
  vi.mocked(api.get).mockResolvedValue({ search: { ...search, status: 'RUNNING', pending: true } });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Ocultar' }));
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  cleanup();

  vi.mocked(api.get).mockResolvedValue({ search: { ...search, status: 'COMPLETED' } });
  open();
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('status')).toBeNull();
  cleanup();

  vi.mocked(api.get).mockResolvedValue({ search: { ...search, status: 'FAILED', failed: 1 } });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Ocultar' }));
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  cleanup();

  open();
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
  expect(screen.queryByRole('status')).toBeNull();
});
