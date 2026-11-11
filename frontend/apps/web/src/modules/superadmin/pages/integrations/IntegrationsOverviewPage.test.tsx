import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import IntegrationsOverviewPage from './IntegrationsOverviewPage';
import type { IntegrationKey, IntegrationSummary } from './types';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN', areas: ['PLATFORM', 'BILLING', 'OPERATIONS', 'CLIENTS'] as string[] }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'admin', platformRole: auth.role, email: 'admin@example.test', platformAreas: auth.areas, isPrimarySuperAdmin: false }, memberships: [] }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  auth.role = 'SUPER_ADMIN';
  auth.areas = ['PLATFORM', 'BILLING', 'OPERATIONS', 'CLIENTS'];
});

const summary = (key: IntegrationKey, name: string, extra: Partial<IntegrationSummary> = {}): IntegrationSummary => ({
  key, name, description: `${name}: uso na plataforma.`, state: 'active', stateLabel: 'Ativa', detail: null, source: 'db', sourceLabel: 'Painel', lastTest: null, testable: true, toggle: null, reviewKey: null, ...extra,
});
const ITEMS = [
  summary('storage', 'Armazenamento', { sourceLabel: 'Painel (S3)', lastTest: { ok: true, at: '2026-11-09T10:00:00Z' } }),
  summary('smtp', 'E-mail', { source: 'env', sourceLabel: 'Servidor (SMTP_HOST)', testable: false }),
  summary('github', 'GitHub', { state: 'error', stateLabel: 'Com erro', detail: 'Token recusado pelo GitHub.', toggle: { enabled: true }, lastTest: { ok: false, at: '2026-11-09T11:00:00Z', error: 'Token recusado pelo GitHub.' } }),
  summary('anthropic', 'Anthropic', { state: 'untested', stateLabel: 'Sem teste', toggle: { enabled: false } }),
];

function Location() { const location = useLocation(); return <output aria-label="Endereço">{location.pathname}</output>; }
function renderPage() {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/superadmin/integrations/overview') return { items: ITEMS } as never;
    if (url === '/superadmin/reviews/catalog') return { targets: [], blockers: [], running: null, settings: { mode: 'api', model: 'modelo', modelLabel: 'Modelo', effort: 'high' } } as never;
    throw new Error(`GET inesperado: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/superadmin/integrations']}><FeedbackProvider><IntegrationsOverviewPage /><Location /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

const row = async (name: string) => (await screen.findByText(name, { selector: 'span' })).closest('tr')!;

describe('visão geral das integrações', () => {
  it('resume a situação de cada integração e leva ao detalhe dela', async () => {
    renderPage();
    const github = await row('GitHub');
    expect(within(github).getByText('Com erro')).toBeTruthy();
    expect(within(github).getByText('Falhou')).toBeTruthy();
    expect(within(await row('E-mail')).getByText('Servidor (SMTP_HOST)')).toBeTruthy();
    expect(within(await row('Anthropic')).getByText('Nunca testada')).toBeTruthy();
    const indicators = within(screen.getByRole('region', { name: 'Indicadores' }));
    expect(indicators.getByText('2 de 4')).toBeTruthy();
    expect(indicators.getByText('abra a integração para ver a mensagem')).toBeTruthy();
    fireEvent.click(within(await row('Armazenamento')).getByRole('link'));
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/integrations/storage');
  });

  it('testa a conexão e desliga pelo menu da linha, só quando a integração permite', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true, detail: 'Token válido para o repositório.' });
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Ações para E-mail' }));
    expect(screen.getByRole('menuitem', { name: 'Configurar' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Testar conexão' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^(Ligar|Desligar)$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ações para E-mail' }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Ações para GitHub' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Testar conexão' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/integrations/github/test', {}));
    await waitFor(() => expect(document.querySelector('[data-sonner-toast][data-type="success"]')?.textContent).toContain('Token válido para o repositório.'));
    fireEvent.click(screen.getByRole('button', { name: 'Ações para GitHub' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desligar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/integrations/github/enabled', { enabled: false }));
  });

  it('suporte consulta e testa, mas não liga nem desliga', async () => {
    auth.role = 'SUPPORT';
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Ações para Anthropic' }));
    expect(screen.getByRole('menuitem', { name: 'Testar conexão' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Ligar' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Configurar' }));
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/integrations/anthropic');
  });
});
