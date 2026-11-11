import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import IntegrationDetailPage from './IntegrationDetailPage';
import type { IntegrationKey, IntegrationSummary } from './types';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'admin', platformRole: auth.role, email: 'admin@example.test', platformAreas: ['PLATFORM', 'BILLING', 'OPERATIONS', 'CLIENTS'], isPrimarySuperAdmin: false }, memberships: [] }),
}));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); auth.role = 'SUPER_ADMIN'; });

const summary = (key: IntegrationKey, name: string, extra: Partial<IntegrationSummary> = {}): IntegrationSummary => ({
  key, name, description: `${name}: uso na plataforma.`, state: 'active', stateLabel: 'Ativa', detail: null, source: 'db', sourceLabel: 'Painel', lastTest: null, testable: true, toggle: null, reviewKey: null, ...extra,
});
const OVERVIEW = [
  summary('storage', 'Armazenamento', { sourceLabel: 'Painel (S3)', detail: 'orvya-documentos' }),
  summary('google', 'Login com Google', { state: 'off', stateLabel: 'Desligada', source: null, sourceLabel: 'Não configurado', testable: false }),
];
const CONFIGURED_GOOGLE = {
  overview: [summary('google', 'Login com Google', { state: 'error', stateLabel: 'Com erro', toggle: { enabled: false }, lastTest: { ok: false, at: '2026-11-09T10:00:00Z', error: 'Credenciais recusadas pelo Google.' } })],
  integrations: { ...fixtures.integrations, google: { ...fixtures.integrations.google, source: 'db', clientId: 'cliente-orvya.apps.googleusercontent.com', secretMasked: '••••9876', lastTest: { ok: false, at: '2026-11-09T10:00:00Z', error: 'Credenciais recusadas pelo Google.' } } },
};

function renderPage(path: string, data: { overview?: IntegrationSummary[]; integrations?: unknown } = {}) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/superadmin/integrations/overview') return { items: data.overview ?? OVERVIEW } as never;
    if (url === '/superadmin/integrations') return (data.integrations ?? fixtures.integrations) as never;
    if (url === '/superadmin/reviews/catalog') return { targets: [], blockers: [], running: null, settings: { mode: 'api', model: 'modelo', modelLabel: 'Modelo', effort: 'high' } } as never;
    throw new Error(`GET inesperado: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><FeedbackProvider><Routes><Route path="/superadmin/integrations/:key" element={<IntegrationDetailPage />} /></Routes></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

describe('detalhe da integração', () => {
  it('abre a integração indicada no endereço, com a situação e a regra de precedência', async () => {
    renderPage('/superadmin/integrations/storage');
    await screen.findByRole('heading', { level: 3, name: 'Armazenamento de arquivos' });
    expect(screen.getByRole('heading', { level: 1, name: 'Armazenamento' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Asaas (plataforma)' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Integrações' }).getAttribute('href')).toBe('/superadmin/integrations');
    expect(within(screen.getByRole('region', { name: 'Como funciona' })).getByText(/A conexão Amazon S3 salva no painel tem prioridade/)).toBeTruthy();
    cleanup();
    renderPage('/superadmin/integrations/google');
    await screen.findByRole('heading', { level: 3, name: 'Login com Google' });
    expect(screen.queryByRole('heading', { name: 'Armazenamento de arquivos' })).toBeNull();
    expect(screen.getByText('Não configurado', { selector: '[data-slot="badge"]' }).getAttribute('data-tone')).toBe('danger');
  });

  it('endereço de integração desconhecida mostra a página não encontrada', async () => {
    renderPage('/superadmin/integrations/desconhecida');
    expect(await screen.findByRole('heading', { name: 'Página não encontrada' })).toBeTruthy();
  });

  it('mostra o resultado do teste no cartão da integração e no mesmo aviso', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    renderPage('/superadmin/integrations/storage');
    await screen.findByRole('heading', { level: 3, name: 'Armazenamento de arquivos' });
    // O cartão tem o próprio teste; o cabeçalho não duplica o botão.
    expect(screen.queryByRole('button', { name: 'Testar conexão' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Testar' }));
    await screen.findByText('Conexão verificada');
    expect(post).toHaveBeenCalledWith('/superadmin/integrations/storage/test', undefined);
    // O desfecho substitui o aviso "processando" do mesmo teste.
    await waitFor(() => expect(document.querySelector('[data-sonner-toast][data-type="success"]')?.textContent).toContain('Teste concluído com sucesso.'));
    expect(document.querySelector('[data-sonner-toast][data-type="loading"]')).toBeNull();
    expect(screen.getByText('Conexão verificada').getAttribute('data-tone')).toBe('success');
  });

  it('mantém os comandos de alteração ocultos para suporte', async () => {
    auth.role = 'SUPPORT';
    renderPage('/superadmin/integrations/storage');
    await screen.findByRole('heading', { level: 3, name: 'Armazenamento de arquivos' });
    for (const name of ['Alterar Amazon S3', 'Voltar ao MinIO', 'Copiar arquivos do MinIO', 'Testar']) expect(screen.queryByRole('button', { name }), name).toBeNull();
    cleanup();
    renderPage('/superadmin/integrations/google', CONFIGURED_GOOGLE);
    await screen.findByRole('heading', { level: 3, name: 'Login com Google' });
    expect(screen.queryByRole('switch', { name: 'Ativa no painel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Configurar' })).toBeNull();
  });

  it('liga a integração pelo cabeçalho e destaca a falha do último teste', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    renderPage('/superadmin/integrations/google', CONFIGURED_GOOGLE);
    await screen.findByRole('heading', { level: 3, name: 'Login com Google' });
    const summaryCard = screen.getByRole('region', { name: 'Resumo' });
    expect(within(summaryCard).getByText('Credenciais recusadas pelo Google.')).toBeTruthy();
    const toggle = within(summaryCard).getByRole('switch', { name: 'Ativa no painel' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/integrations/google/enabled', { enabled: true }));
    await waitFor(() => expect(document.querySelector('[data-sonner-toast][data-type="success"]')?.textContent).toContain('Integração ligada.'));
  });
});
