import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import ProfilePage from './ProfilePage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({
    user: {
      id: 'u1',
      name: 'Pessoa Teste',
      nickname: null,
      email: 'pessoa@teste.local',
      hasPhoto: false,
      google: null,
      platformRole: 'NONE',
    },
    tenant: { id: 't1', name: 'Escritório' },
    membership: { profile: 'COORDINATOR' },
    features: {},
    plan: null,
  }),
  useRefreshMe: () => vi.fn(),
  usePerms: () => ({ can: () => true, feature: () => true, planFeature: () => true, readOnly: false }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const checked = (group: HTMLElement, name: string) =>
  within(group).getByRole('radio', { name }).getAttribute('aria-checked');

it('as preferências de notificação mostram só avisos que existem, com o padrão de cada um', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path === '/me/preferences'
        ? { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {} }
        : {}) as never,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/profile/notifications']}>
          <Routes>
            <Route path="/app/profile/:tab" element={<ProfilePage />} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('radiogroup', { name: 'Andamentos' });
  // Os comentários manuais nas atividades saíram (só fica o histórico automático, sem aviso): a opção também saiu.
  expect(screen.queryByRole('radiogroup', { name: 'Comentários nas atividades' })).toBeNull();
  // Não existe aviso de processo baixado: a opção sem efeito saiu da tela.
  expect(screen.queryByText('Processos baixados na justiça')).toBeNull();
  // O resumo diário de atrasadas vai por e-mail só para quem escolhe.
  expect(
    checked(
      screen.getByRole('radiogroup', { name: 'Tarefas atrasadas' }),
      'Receber apenas na área de notificações',
    ),
  ).toBe('true');
  expect(
    checked(
      screen.getByRole('radiogroup', { name: 'Tarefas delegadas' }),
      'Receber por email e na área de notificações',
    ),
  ).toBe('true');
  // Os dois e-mails diários da agenda vêm em dias úteis, cada um com a sua frequência e o horário de envio.
  expect(
    checked(
      screen.getByRole('radiogroup', { name: 'Compromissos do dia (agenda)' }),
      'Receber por email apenas em dias úteis',
    ),
  ).toBe('true');
  expect(
    checked(
      screen.getByRole('radiogroup', { name: 'Relatório do dia (agenda)' }),
      'Receber por email apenas em dias úteis',
    ),
  ).toBe('true');
  expect(
    screen.getByText('Resumo diário, às 19h, das atividades do dia cumpridas, não cumpridas e pendentes.'),
  ).toBeTruthy();
  client.clear();
});

it('o relatório do dia grava a frequência própria, sem mudar a dos compromissos', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path === '/me/preferences'
        ? {
            timezone: 'America/Sao_Paulo',
            notificationPrefs: { dailyDigest: 'EVERY_DAY' },
            widgetsConfig: {},
          }
        : {}) as never,
  );
  const put = vi
    .spyOn(api, 'put')
    .mockImplementation(
      async (_path, body) =>
        ({ timezone: 'America/Sao_Paulo', widgetsConfig: {}, ...(body as object) }) as never,
    );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/profile/notifications']}>
          <Routes>
            <Route path="/app/profile/:tab" element={<ProfilePage />} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  const report = await screen.findByRole('radiogroup', { name: 'Relatório do dia (agenda)' });
  fireEvent.click(within(report).getByRole('radio', { name: 'Não receber' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await vi.waitFor(() => expect(put).toHaveBeenCalled());
  expect(put.mock.calls[0][1]).toEqual({
    notificationPrefs: { dailyDigest: 'EVERY_DAY', dailyReport: 'NONE' },
  });
  client.clear();
});

it('a coluna Celular liga e desliga o push de cada aviso e fica indisponível sem a área de notificações', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path === '/me/preferences'
        ? {
            timezone: 'America/Sao_Paulo',
            notificationPrefs: { inApp: { publications: false }, push: { comments: false } },
            widgetsConfig: {},
          }
        : {}) as never,
  );
  const put = vi
    .spyOn(api, 'put')
    .mockImplementation(
      async (_path, body) =>
        ({ timezone: 'America/Sao_Paulo', widgetsConfig: {}, ...(body as object) }) as never,
    );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/profile/notifications']}>
          <Routes>
            <Route path="/app/profile/:tab" element={<ProfilePage />} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  const tasks = await screen.findByRole('checkbox', { name: 'Tarefas delegadas: receber no celular' });
  expect(tasks.getAttribute('aria-checked')).toBe('true');
  expect(
    screen.queryByRole('checkbox', { name: 'Comentários nas atividades: receber no celular' }),
  ).toBeNull();
  // Sem aviso na área de notificações não há push: a opção fica desligada e indisponível.
  const publications = screen.getByRole('checkbox', { name: 'Publicações: receber no celular' });
  expect(publications.getAttribute('aria-checked')).toBe('false');
  expect(publications.hasAttribute('disabled')).toBe(true);
  // Os e-mails diários da agenda não vão ao celular.
  expect(
    screen.queryByRole('checkbox', { name: 'Compromissos do dia (agenda): receber no celular' }),
  ).toBeNull();
  fireEvent.click(tasks);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Eventos da agenda: receber no celular' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await vi.waitFor(() => expect(put).toHaveBeenCalled());
  expect(put.mock.calls[0][1]).toEqual({
    notificationPrefs: {
      inApp: { publications: false },
      push: { comments: false, tasks: false, events: false, hearings: false, deadlines: false },
    },
  });
  client.clear();
});
