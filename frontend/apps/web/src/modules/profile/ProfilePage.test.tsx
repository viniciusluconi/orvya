import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import ProfilePage from './ProfilePage';

const account = vi.hoisted(() => ({ user: {} as Record<string, unknown> }));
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
      ...account.user,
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
  account.user = {};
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
  expect(screen.getByText(/valor alterado no provedor, estorno e contestação/)).toBeTruthy();
  // A dica diz tudo o que a opção liga ou desliga, e onde o aviso não existe.
  expect(
    screen.getByText(
      'Tarefa delegada a você ou à sua equipe, recebida pela fila ou em que você foi envolvido, o lembrete dela e a conclusão da que você criou.',
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(
      'Boleto ou fatura aberta (só nas contas do Asaas), envelope do ODSign visualizado e documento baixado no Portal do Cliente.',
    ),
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

it('o push no celular não aparece na tela nem é regravado ao salvar', async () => {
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
  const publications = await screen.findByRole('radiogroup', { name: 'Publicações' });
  expect(screen.queryByRole('checkbox', { name: /celular/i })).toBeNull();
  fireEvent.click(within(publications).getByRole('radio', { name: 'Receber apenas na área de notificações' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await vi.waitFor(() => expect(put).toHaveBeenCalled());
  expect(put.mock.calls[0][1]).toEqual({
    notificationPrefs: { inApp: { publications: true }, email: { publications: false } },
  });
  client.clear();
});

it('Google e Apple ficam em Contato e acesso, inclusive no retorno do Google pelo endereço da antiga aba Segurança', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ googleLoginEnabled: true, appleLoginEnabled: true } as never);
  const open = (path: string) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <FeedbackProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/app/profile/:tab" element={<ProfilePage />} />
            </Routes>
          </MemoryRouter>
        </FeedbackProvider>
      </QueryClientProvider>,
    );
  };
  open('/app/profile/security?google=conectada');
  expect(await screen.findByText('Contato e acesso')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Conectar conta Google' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Conectar ID Apple' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Alterar senha' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Segurança' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Privacidade' })).toBeNull();
});

it.each([
  ['a Apple', { apple: { email: 'pessoa@privaterelay.appleid.com', linkedAt: null } }],
  ['o Google', { google: { email: 'pessoa@gmail.com', linkedAt: null } }],
])('conta que só entra com %s não diz que tem senha: leva a definir uma por e-mail', async (provider, link) => {
  account.user = { ...link, hasPassword: false };
  vi.spyOn(api, 'get').mockResolvedValue({} as never);
  const Forgot = () => <p>Recuperar {(useLocation().state as { email: string }).email}</p>;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/profile/identification']}>
          <Routes>
            <Route path="/app/profile/:tab" element={<ProfilePage />} />
            <Route path="/forgot-password" element={<Forgot />} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Não definida')).toBeTruthy();
  expect(screen.getByText(`Você entra com ${provider}. O código para criar a senha vai por e-mail.`)).toBeTruthy();
  expect(screen.queryByLabelText('Senha definida')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Alterar senha' })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Definir senha' }));
  expect(await screen.findByText('Recuperar pessoa@teste.local')).toBeTruthy();
});

it('foto recusada mostra o motivo', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({} as never);
  vi.spyOn(api, 'upload').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'file', message: 'Formato inválido. Envie uma imagem JPG, PNG ou WEBP.' }],
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/profile/identification']}>
          <Routes>
            <Route path="/app/profile/:tab" element={<ProfilePage />} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByLabelText(/^Nome/);
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] },
  });
  expect(await screen.findByText('Formato inválido. Envie uma imagem JPG, PNG ou WEBP.')).toBeTruthy();
});
