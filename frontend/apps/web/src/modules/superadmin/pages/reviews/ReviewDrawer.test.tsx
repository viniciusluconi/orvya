import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ReviewDrawer } from './ReviewDrawer';
import type { ReviewDetail } from './reviewTypes';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'admin', platformRole: auth.role, platformAreas: ['OPERATIONS'], isPrimarySuperAdmin: false }, memberships: [] }),
}));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); auth.role = 'SUPER_ADMIN'; });

const availableAt = '2026-11-16T09:30:00.000Z';
const FINISHED: ReviewDetail = {
  id: 'r1', targetKey: 'module.financial', targetName: 'Financeiro', kind: 'module', status: 'NAO_INTEGRO', summary: 'Dois achados; um corrigido.',
  requestedBy: { id: 'admin', name: 'Administrador' }, model: 'claude-opus', effort: 'high', mode: 'api',
  queuedAt: '2026-11-09T09:00:00Z', startedAt: '2026-11-09T09:01:00Z', finishedAt: '2026-11-09T09:30:00Z',
  usage: { input: 1000, output: 200, cacheRead: 500, cacheWrite: 100, turns: 12 },
  findings: [
    { title: 'Arredondamento da multa', severity: 'alta', file: 'app/Modules/Financial/EntriesService.php', fixed: true, detail: 'Usava float.' },
    { title: 'Mensagem sem tradução', severity: 'baixa', file: null, fixed: false, detail: '' },
  ],
  changedFiles: ['app/Modules/Financial/EntriesService.php'],
  checks: [{ key: 'phpunit', label: 'Testes do backend', ok: true }, { key: 'lint', label: 'Lint', ok: false }],
  log: '[09:01:00] IA: lendo o módulo\n[09:02:00] → ler arquivo\n[09:03:00]  ✓ testes passaram',
  cancelRequested: false, heartbeatAt: null, availableAt, docPath: 'docs/integridade/module.financial.md',
};

function renderDrawer(detail: ReviewDetail, onClose = vi.fn()) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === `/superadmin/reviews/${detail.id}`) return detail as never;
    if (url === `/superadmin/reviews/${detail.id}/diff`) return { diff: '--- a\n+++ b\n@@ -1 +1 @@\n-round($valor)\n+bcround($valor)' } as never;
    throw new Error(`GET inesperado: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><ReviewDrawer reviewId={detail.id} onClose={onClose} /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return onClose;
}

describe('relatório da revisão por IA', () => {
  it('mostra o resultado, os achados, as verificações e quando a próxima revisão fica disponível', async () => {
    renderDrawer(FINISHED);
    const dialog = await screen.findByRole('dialog', { name: 'Revisão · Financeiro' });
    const status = within(dialog).getByRole('status');
    expect(within(status).getByText('Não íntegro')).toBeTruthy();
    expect(within(status).getByText(`Nova revisão a partir de ${dateTime(availableAt)}`)).toBeTruthy();
    expect(within(dialog).getByText('Dois achados; um corrigido.')).toBeTruthy();
    expect(within(dialog).getByText('Achados (2)')).toBeTruthy();
    expect(within(dialog).getByText('Corrigido')).toBeTruthy();
    expect(within(dialog).getByText('Pendente')).toBeTruthy();
    expect(within(dialog).getByText('12 passos · 1.600 tokens de entrada (500 do cache) · 200 de saída')).toBeTruthy();
    expect(within(dialog).getByText('Lint').parentElement!.textContent).toContain('falhou');
    expect(within(within(dialog).getByRole('log', { name: 'Registro da revisão' })).getByText('IA: lendo o módulo')).toBeTruthy();
    // Revisão concluída não tem o que cancelar; o commit das alterações fica a um clique, no repositório.
    expect(within(dialog).queryByRole('button', { name: 'Cancelar revisão' })).toBeNull();
    expect(within(dialog).getByRole('link', { name: 'Revisões › Repositório' }).getAttribute('href')).toBe('/superadmin/reviews?tab=repository');
  });

  it('abre as diferenças de cada arquivo alterado', async () => {
    renderDrawer(FINISHED);
    const dialog = await screen.findByRole('dialog', { name: 'Revisão · Financeiro' });
    const file = within(dialog).getByRole('button', { name: 'app/Modules/Financial/EntriesService.php' });
    expect(file.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(file);
    expect(file.getAttribute('aria-expanded')).toBe('true');
    const diff = await within(dialog).findByLabelText('Diferenças em app/Modules/Financial/EntriesService.php');
    expect(diff.textContent).toContain('+bcround($valor)');
    expect(api.get).toHaveBeenCalledWith('/superadmin/reviews/r1/diff', { path: 'app/Modules/Financial/EntriesService.php' }, expect.anything());
  });

  it('cancela a revisão em andamento depois de confirmar', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({});
    renderDrawer({ ...FINISHED, status: 'RUNNING', summary: null, finishedAt: null, availableAt: null, findings: [], checks: [], changedFiles: [] });
    const dialog = await screen.findByRole('dialog', { name: 'Revisão · Financeiro' });
    expect(within(dialog).getByText('A IA está revisando o módulo')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar revisão' }));
    const confirm = await screen.findByRole('dialog', { name: 'Cancelar esta revisão?' });
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancelar revisão' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/reviews/r1/cancel'));
  });

  it('quem só consulta acompanha sem poder cancelar, e Esc fecha a gaveta', async () => {
    auth.role = 'SUPPORT';
    const onClose = renderDrawer({ ...FINISHED, status: 'QUEUED', availableAt: null });
    const dialog = await screen.findByRole('dialog', { name: 'Revisão · Financeiro' });
    expect(within(dialog).getByText('Aguardando o executor de revisões')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Cancelar revisão' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
