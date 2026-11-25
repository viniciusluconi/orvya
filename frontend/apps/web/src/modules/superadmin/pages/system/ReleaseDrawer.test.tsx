import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { ReleaseDrawer } from './ReleaseDrawer';
import type { GitHubConfig, GitStatus } from '../integrations/types';
import type { SystemPanelData } from './types';

const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

const PANEL: SystemPanelData = {
  version: { current: '1.0.2', gitSha: 'abc1234', laravel: '13.0.0', php: '8.4.0', environment: 'production', debug: false },
  deployAgent: true,
  hostAgent: true,
  actions: [],
  errors: [],
  releases: [],
  active: null,
  releaseNotes: null,
  ai: { usable: true, model: 'Claude' },
  executor: { available: true },
  github: { enabled: true, configured: true },
};

const repository = (extra: Partial<GitStatus> = {}): GitStatus => ({
  checkedAt: new Date().toISOString(), isRepo: true, branch: 'main', remoteUrl: 'https://github.com/x/y', head: 'abc1234 msg',
  pending: 0, files: [], ahead: 0, behind: 0, problem: null, error: null, ...extra,
});
const githubConfig = (repo: GitStatus | null, executor = true): GitHubConfig => ({ enabled: true, configured: true, tokenMasked: '••••abcd', tokenSource: 'db', lastTest: null, repository: repo, executor: { available: executor } });
const task = (id: string, kind: string, status: string, result: unknown = null) => ({ id, kind, status, result, error: null, createdAt: '', finishedAt: null });
const RELEASE = { id: 'r9', version: '1.0.3', previousVersion: '1.0.2', notes: '- Ajuste no login', changes: [], status: 'PENDING', statusLabel: 'Aguardando o agente', log: null, requestedBy: null, createdAt: '', startedAt: null, finishedAt: null };

function renderDrawer(data: SystemPanelData, repo: () => GitStatus | null) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/superadmin/integrations/github') return githubConfig(repo(), data.executor.available) as never;
    if (url === '/superadmin/system/releases/notes/t1') return task('t1', 'release.notes', 'DONE', { text: '- Ajuste no login' }) as never;
    if (url === '/superadmin/system/releases/notes/t2') return task('t2', 'release.changelog', 'DONE', { version: '1.0.3', message: 'Notas da versão 1.0.3 salvas no CHANGELOG.md.' }) as never;
    throw new Error(`GET inesperado: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  const onRequested = vi.fn();
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><ReleaseDrawer data={data} onClose={vi.fn()} onRequested={onRequested} /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return { client, onRequested };
}

const drawer = async () => within(await screen.findByRole('dialog', { name: 'Alterar versão do aplicativo' }));
const button = (dialog: ReturnType<typeof within>, name: string) => dialog.getByRole('button', { name }) as HTMLButtonElement;
const notesField = (dialog: ReturnType<typeof within>) => dialog.getByRole('textbox', { name: /Notas da versão/ }) as HTMLTextAreaElement;

describe('Alterar versão do aplicativo', () => {
  it('gera e salva as notas antes de liberar o commit, o envio e a publicação', async () => {
    let repo = repository({ pending: 2, files: ['M a.php', 'M b.php'] });
    const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url === '/superadmin/system/releases/notes') return task('t1', 'release.notes', 'QUEUED') as never;
      if (url === '/superadmin/system/releases') return RELEASE as never;
      throw new Error(`POST inesperado: ${url}`);
    });
    const put = vi.spyOn(api, 'put').mockResolvedValue(task('t2', 'release.changelog', 'QUEUED') as never);
    const { client, onRequested } = renderDrawer(PANEL, () => repo);
    const dialog = await drawer();
    await dialog.findByText('2 alteração(ões) sem commit');

    // Antes das notas salvas: commit, envio e publicação desligados.
    expect(dialog.getByText(/Salve as notas da versão \(etapa 1\) para liberar o commit e o envio/)).toBeTruthy();
    expect(button(dialog, 'Criar commit').disabled).toBe(true);
    expect(button(dialog, 'Salvar notas').disabled).toBe(true);
    expect(button(dialog, 'Alterar versão e publicar').disabled).toBe(true);

    // Um campo só, gerado pela IA e salvo no CHANGELOG.md.
    fireEvent.click(button(dialog, 'Gerar com IA'));
    await waitFor(() => expect(notesField(dialog).value).toBe('- Ajuste no login'));
    expect(post).toHaveBeenCalledWith('/superadmin/system/releases/notes', { version: '1.0.3' });
    fireEvent.click(button(dialog, 'Salvar notas'));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/system/releases/notes', { version: '1.0.3', notes: '- Ajuste no login' }));
    expect(await dialog.findByText(/Salvas no CHANGELOG\.md/)).toBeTruthy();

    // Notas salvas: o commit fica liberado, e a publicação espera o commit e o envio.
    await waitFor(() => expect(button(dialog, 'Criar commit').disabled).toBe(false));
    expect(dialog.queryByText(/Salve as notas da versão \(etapa 1\)/)).toBeNull();
    expect(dialog.getByText('Commit das alterações (2 sem commit)')).toBeTruthy();
    expect(button(dialog, 'Alterar versão e publicar').disabled).toBe(true);

    repo = repository({ pending: 0, ahead: 1 });
    await act(() => client.invalidateQueries({ queryKey: ['sa', 'integrations'] }));
    expect(await dialog.findByText('Envio ao GitHub (1 commit(s) a enviar)')).toBeTruthy();
    expect(button(dialog, 'Alterar versão e publicar').disabled).toBe(true);

    repo = repository({ pending: 0, ahead: 0 });
    await act(() => client.invalidateQueries({ queryKey: ['sa', 'integrations'] }));
    await waitFor(() => expect(button(dialog, 'Alterar versão e publicar').disabled).toBe(false));
    fireEvent.click(button(dialog, 'Alterar versão e publicar'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/system/releases', { version: '1.0.3', notes: '- Ajuste no login' }));
    await waitFor(() => expect(onRequested).toHaveBeenCalled());
  });

  it('reabre com as notas salvas e pede para salvar de novo quando elas mudam', async () => {
    renderDrawer({ ...PANEL, releaseNotes: { version: '1.0.4', notes: '- Ajuste salvo', savedAt: '2026-11-25T10:00:00.000Z', savedBy: 'Ana' } }, () => repository());
    const dialog = await drawer();
    await dialog.findByText('Nenhuma alteração sem commit');
    expect((dialog.getByRole('textbox', { name: /Nova versão/ }) as HTMLInputElement).value).toBe('1.0.4');
    expect(notesField(dialog).value).toBe('- Ajuste salvo');
    expect(dialog.getByText(/Salvas no CHANGELOG\.md em/)).toBeTruthy();
    expect(button(dialog, 'Salvar notas').disabled).toBe(true);
    expect(button(dialog, 'Alterar versão e publicar').disabled).toBe(false);

    fireEvent.change(notesField(dialog), { target: { value: '- Ajuste salvo\n- Outro ajuste' } });
    expect(dialog.getByText(/As notas ou a versão mudaram depois de salvas \(versão 1\.0\.4\)/)).toBeTruthy();
    expect(dialog.getByText(/Salve as notas da versão \(etapa 1\)/)).toBeTruthy();
    expect(button(dialog, 'Salvar notas').disabled).toBe(false);
    expect(button(dialog, 'Alterar versão e publicar').disabled).toBe(true);
  });

  it('sem o executor de revisões, as notas vão com o pedido', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(RELEASE as never);
    renderDrawer({ ...PANEL, ai: { usable: false, model: 'Claude' }, executor: { available: false } }, () => null);
    const dialog = await drawer();
    await dialog.findByText(/executor de revisões não está em execução/);
    expect(dialog.getByText(/as notas vão com o pedido e o agente as acrescenta ao CHANGELOG\.md depois da publicação/)).toBeTruthy();
    expect(button(dialog, 'Gerar com IA').disabled).toBe(true);
    expect(button(dialog, 'Salvar notas').disabled).toBe(true);
    expect(button(dialog, 'Alterar versão e publicar').disabled).toBe(true);

    fireEvent.change(notesField(dialog), { target: { value: '- Ajuste no login' } });
    expect(button(dialog, 'Alterar versão e publicar').disabled).toBe(false);
    fireEvent.click(button(dialog, 'Alterar versão e publicar'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/system/releases', { version: '1.0.3', notes: '- Ajuste no login' }));
  });
});
