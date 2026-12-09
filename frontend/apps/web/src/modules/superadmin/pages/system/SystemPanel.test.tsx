import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { ReleaseHistory, SystemCard, SystemPanel } from './SystemPanel';
import { GitOperations } from '../repository/git';
import type { GitHubConfig } from '../integrations/types';
import type { SystemPanelData } from './types';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: {
      id: 'admin',
      platformRole: auth.role,
      email: 'admin@example.test',
      platformAreas: ['OPERATIONS'],
      isPrimarySuperAdmin: false,
    },
    memberships: [],
  }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  auth.role = 'SUPER_ADMIN';
});

const PANEL: SystemPanelData = {
  version: {
    current: '1.0.2',
    gitSha: 'abc1234',
    laravel: '12.0.0',
    php: '8.4.0',
    environment: 'production',
    debug: false,
  },
  deployAgent: false,
  hostAgent: true,
  actions: [
    { key: 'clear-cache', label: 'Limpar cache' },
    { key: 'restart-workers', label: 'Reiniciar workers' },
    { key: 'retry-failed', label: 'Reprocessar tarefas com falha' },
  ],
  errors: [
    {
      at: '2026-11-11T10:00:00.000Z',
      level: 'ERROR',
      message: 'Falha ao gerar relatório',
      exception: 'RuntimeException',
    },
  ],
  releases: [
    {
      id: 'r1',
      version: '1.0.2',
      previousVersion: '1.0.1',
      notes: 'Ajuste no login',
      status: 'SUCCESS',
      statusLabel: 'Concluída',
      log: '==> ok',
      requestedBy: 'Ana',
      createdAt: '2026-11-10T10:00:00.000Z',
      startedAt: null,
      finishedAt: null,
    },
  ],
  active: null,
  releaseNotes: null,
  executor: { available: false },
  github: { enabled: true, configured: false },
};

function wrap(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>{node}</FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('sistema no Painel', () => {
  it('mostra versão, aviso do agente, últimos erros e histórico de versões', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/superadmin/system') return PANEL as never;
      throw new Error(`GET inesperado: ${url}`);
    });
    wrap(
      <>
        <SystemCard />
        <ReleaseHistory />
        <SystemPanel />
      </>,
    );
    await screen.findByText('Agente de troca de versão não instalado');
    expect(screen.getByRole('region', { name: 'Sistema' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Histórico de versões' })).toBeTruthy();
    expect(screen.getAllByText('1.0.2', { selector: 'strong' }).length).toBeGreaterThan(0);
    expect(screen.getByText('abc1234')).toBeTruthy();
    expect(screen.getByText('Falha ao gerar relatório')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Alterar versão' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /1\.0\.2.*antes 1\.0\.1/ }));
    expect(screen.getByText('Ajuste no login')).toBeTruthy();
  });

  it('leitura sem escrita não mostra ações nem a troca de versão', async () => {
    auth.role = 'SUPPORT';
    vi.spyOn(api, 'get').mockResolvedValue(PANEL as never);
    wrap(
      <>
        <SystemCard />
        <ReleaseHistory />
        <SystemPanel />
      </>,
    );
    await screen.findByText('Falha ao gerar relatório');
    expect(screen.queryByRole('button', { name: 'Alterar versão' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Limpar' })).toBeNull();
  });
});

describe('commit, envio e pull do GitHub', () => {
  const config = (extra: Partial<GitHubConfig> = {}): GitHubConfig => ({
    enabled: true,
    configured: true,
    tokenMasked: '••••abcd',
    tokenSource: 'db',
    lastTest: null,
    repository: {
      checkedAt: new Date().toISOString(),
      isRepo: true,
      branch: 'main',
      remoteUrl: 'https://github.com/x/y',
      head: 'abc1234 msg',
      pending: 2,
      files: ['a.php', 'b.php'],
      ahead: 0,
      behind: 0,
      problem: null,
      error: null,
    },
    executor: { available: true },
    ...extra,
  });

  it('ficam visíveis mesmo sem o executor, desligados e com o motivo', () => {
    wrap(<GitOperations config={config({ executor: { available: false }, repository: null })} />);
    expect((screen.getByRole('button', { name: 'Criar commit' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Enviar ao GitHub' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText(/executor do repositório não está em execução/)).toBeTruthy();
  });

  it('com alterações pendentes, o commit pede a mensagem e o envio espera o commit', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      id: 't1',
      kind: 'git.commit',
      status: 'QUEUED',
      result: null,
      error: null,
      createdAt: '',
      finishedAt: null,
    } as never);
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 't1',
      kind: 'git.commit',
      status: 'QUEUED',
      result: null,
      error: null,
      createdAt: '',
      finishedAt: null,
    } as never);
    wrap(<GitOperations config={config()} summary />);
    expect(screen.getByText('2 alteração(ões) sem commit')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Enviar ao GitHub' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('button', { name: 'Criar commit' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Mensagem do commit'), {
      target: { value: '  Ajusta o total  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar commit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Criar commit' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/superadmin/integrations/github/tasks', {
        kind: 'git.commit',
        message: 'Ajusta o total',
      }),
    );
  });

  it('"Trazer do GitHub" só aparece com a opção de pull e espera o commit das alterações pendentes', () => {
    wrap(<GitOperations config={config()} summary />);
    expect(screen.queryByRole('button', { name: 'Trazer do GitHub' })).toBeNull();
    cleanup();
    wrap(<GitOperations config={config()} summary pull />);
    expect((screen.getByRole('button', { name: 'Trazer do GitHub' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('com o GitHub à frente, traz os commits sem enviar nada', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      id: 't2',
      kind: 'git.pull',
      status: 'QUEUED',
      result: null,
      error: null,
      createdAt: '',
      finishedAt: null,
    } as never);
    vi.spyOn(api, 'get').mockResolvedValue({
      id: 't2',
      kind: 'git.pull',
      status: 'QUEUED',
      result: null,
      error: null,
      createdAt: '',
      finishedAt: null,
    } as never);
    const base = config().repository!;
    wrap(
      <GitOperations
        config={config({ repository: { ...base, pending: 0, files: [], behind: 3 } })}
        summary
        pull
      />,
    );
    expect(screen.getByText('3 commit(s) do GitHub a integrar')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Trazer do GitHub' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/3 commit\(s\) novo\(s\) no GitHub/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Trazer do GitHub' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/superadmin/integrations/github/tasks', { kind: 'git.pull' }),
    );
  });
});
