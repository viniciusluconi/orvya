import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import WelcomeOabHost from './WelcomeOabHost';
import { closeWelcomeOab, openWelcomeOab } from './welcomeOabState';

const auth = vi.hoisted(() => ({ pending: true, refresh: vi.fn() }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'user', welcomeOabPending: auth.pending },
    tenant: { id: 'office', readOnly: false },
    impersonation: null,
  }),
  usePerms: () => ({ can: () => true, feature: () => true }),
  useRefreshMe: () => auth.refresh,
}));
const clients: QueryClient[] = [];
beforeEach(() => {
  auth.pending = true;
  auth.refresh.mockReset();
  localStorage.clear();
  closeWelcomeOab();
  vi.spyOn(api, 'get').mockResolvedValue({ search: null });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
function open(entry = '/app/workspace') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <FeedbackProvider>
          <WelcomeOabHost />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
it('com a OAB vinda da busca pública do site, importa logo depois do cadastro sem pedir de novo', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'search' } as never);
  open('/app/workspace?oab=123456&uf=pr');
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/lawsuit-monitors/welcome-oab', { oabNumber: '123456', oabUf: 'PR' }),
  );
  expect(post).toHaveBeenCalledTimes(1);
});
it('não abre sozinho: o modal só aparece pelo lembrete, e "Agora não" fecha sem buscar', async () => {
  const post = vi.spyOn(api, 'post');
  open();
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => openWelcomeOab());
  await screen.findByRole('dialog', { name: 'Que bom ter você no Orvya!' });
  fireEvent.click(screen.getByRole('button', { name: 'Agora não' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(post).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Buscar meus processos/ })).toBeNull();
});
it('"Não tenho OAB" encerra as boas-vindas no servidor sem iniciar busca', async () => {
  const post = vi.spyOn(api, 'post');
  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined as never);
  open();
  act(() => openWelcomeOab());
  fireEvent.click(await screen.findByRole('button', { name: 'Não tenho OAB' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/lawsuit-monitors/welcome-oab'));
  await waitFor(() => expect(auth.refresh).toHaveBeenCalled());
  expect(post).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
it('valida OAB e UF, inicia a busca padrão e libera a interface com progresso', async () => {
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    auth.pending = false;
    vi.mocked(api.get).mockResolvedValue({
      search: { id: 'search', status: 'RUNNING', pending: true, found: 2, imported: 1, failed: 0 },
    });
    return { id: 'search' };
  });
  open();
  act(() => openWelcomeOab());
  fireEvent.click(await screen.findByRole('button', { name: 'Buscar meus processos' }));
  await screen.findByText('Selecione o estado.');
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Número da OAB/), { target: { value: '123.456a' } });
  fireEvent.change(screen.getByLabelText(/Estado \(UF\)/), { target: { value: 'SP' } });
  fireEvent.click(screen.getByRole('button', { name: 'Buscar meus processos' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/lawsuit-monitors/welcome-oab', { oabNumber: '123456A', oabUf: 'SP' }),
  );
  await screen.findByText('1 adicionado · 2 encontrados');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(/vagas de monitoramento/)).toBeNull();
  expect(screen.getByRole('link', { name: 'Ver resultados' }).getAttribute('href')).toContain(
    'search=search',
  );
});
it('conta os processos monitorados e avisa quando as vagas do plano acabam', async () => {
  auth.pending = false;
  vi.mocked(api.get).mockResolvedValue({
    search: {
      id: 'search',
      status: 'RUNNING',
      pending: true,
      found: 5,
      imported: 3,
      monitored: 2,
      monitoringFull: true,
      failed: 0,
    },
  });
  open();
  await screen.findByText('3 adicionados · 5 encontrados · 2 monitorados');
  expect(
    screen.getByText(
      'Não há mais vagas de monitoramento no plano. Os demais processos ficam sem monitoramento.',
    ),
  ).toBeTruthy();
});
it('diz que a busca terminou em parte, com o motivo, mesmo com o andamento já ocultado', async () => {
  auth.pending = false;
  const search = { id: 'search', status: 'LINKED', pending: false, found: 2, imported: 2, failed: 0 };
  vi.mocked(api.get).mockResolvedValue({ search: { ...search, status: 'RUNNING', pending: true } });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Ocultar' }));
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  cleanup();

  const errorMessage = 'Uma das fontes não terminou a consulta, e a lista pode estar incompleta.';
  vi.mocked(api.get).mockResolvedValue({ search: { ...search, errorCode: 'SEARCH_PARTIAL', errorMessage } });
  open();
  await screen.findByText('Busca pela OAB concluída em parte');
  expect(screen.getByText(errorMessage)).toBeTruthy();
  cleanup();

  // Lida por inteiro, com processos fora da lista: concluída, com o aviso.
  vi.mocked(api.get).mockResolvedValue({
    search: {
      ...search,
      id: 'other',
      errorCode: 'SEARCH_WITHOUT_PARTIES',
      errorMessage: '1 processo ficou fora da lista.',
    },
  });
  open();
  await screen.findByText('Busca pela OAB concluída');
  expect(screen.getByText('1 processo ficou fora da lista.')).toBeTruthy();
});
it('não abre o modal depois que a etapa já foi concluída', async () => {
  auth.pending = false;
  open();
  act(() => openWelcomeOab());
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(screen.queryByRole('dialog')).toBeNull();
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
