import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import IntegrationsOverviewPage from './IntegrationsOverviewPage';
import type { IntegrationKey, IntegrationSummary } from './types';

const auth = vi.hoisted(() => ({
  role: 'SUPER_ADMIN',
  areas: ['PLATFORM', 'BILLING', 'OPERATIONS', 'CLIENTS'] as string[],
}));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: {
      id: 'admin',
      platformRole: auth.role,
      email: 'admin@example.test',
      platformAreas: auth.areas,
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
  auth.areas = ['PLATFORM', 'BILLING', 'OPERATIONS', 'CLIENTS'];
});

const summary = (
  key: IntegrationKey,
  name: string,
  extra: Partial<IntegrationSummary> = {},
): IntegrationSummary => ({
  key,
  name,
  description: `${name}: uso na plataforma.`,
  state: 'active',
  stateLabel: 'Ativa',
  detail: null,
  source: 'db',
  sourceLabel: 'Painel',
  lastTest: null,
  testable: true,
  toggle: null,
  ...extra,
});
const ITEMS = [
  summary('storage', 'Armazenamento', {
    sourceLabel: 'Painel (S3)',
    lastTest: { ok: true, at: '2026-11-09T10:00:00Z' },
  }),
  summary('smtp', 'E-mail', { source: 'env', sourceLabel: 'Servidor (SMTP_HOST)', testable: false }),
  summary('ads-conversions', 'Conversões de anúncios'),
  summary('github', 'GitHub'),
  summary('google', 'Login com Google', {
    state: 'error',
    stateLabel: 'Com erro',
    detail: 'Token recusado pelo Google.',
    toggle: { enabled: true },
    lastTest: { ok: false, at: '2026-11-09T11:00:00Z', error: 'Token recusado pelo Google.' },
  }),
  summary('fabrica-calculos', 'Fábrica de Cálculos', {
    state: 'untested',
    stateLabel: 'Sem teste',
    toggle: { enabled: false },
  }),
];

function Location() {
  const location = useLocation();
  return <output aria-label="Endereço">{location.pathname}</output>;
}
function renderPage() {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/superadmin/integrations/overview') return { items: ITEMS } as never;
    throw new Error(`GET inesperado: ${url}`);
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/superadmin/integrations']}>
        <FeedbackProvider>
          <IntegrationsOverviewPage />
          <Location />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const row = async (name: string) => screen.findByRole('article', { name });

describe('visão geral das integrações', () => {
  it('resume a situação de cada integração e leva ao detalhe dela', async () => {
    renderPage();
    const google = await row('Login com Google');
    for (const name of ['GitHub', 'Conversões de anúncios']) expect(screen.queryByText(name)).toBeNull();
    expect(within(google).getByText('Com erro')).toBeTruthy();
    expect(within(google).getByText('Falhou')).toBeTruthy();
    expect(within(await row('E-mail')).getByText('Servidor (SMTP_HOST)')).toBeTruthy();
    expect(within(await row('Fábrica de Cálculos')).getByText('Nunca testada')).toBeTruthy();
    // Sem blocos só informativos: nem indicadores, nem notas, nem a antiga revisão por IA (que tinha área própria no menu).
    expect(screen.queryByRole('region', { name: 'Indicadores' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Revisão por IA' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Revisar integrações' })).toBeNull();
    fireEvent.click(within(await row('Armazenamento')).getByRole('link'));
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/integrations/storage');
  });

  it('testa a conexão e desliga pelo menu da linha, só quando a integração permite', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true, detail: 'Credenciais válidas.' });
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    renderPage();
    await row('E-mail');
    expect(screen.queryByRole('button', { name: 'Ações para E-mail' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ações para Login com Google' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Testar conexão' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/integrations/google/test', {}));
    await waitFor(() =>
      expect(document.querySelector('[data-sonner-toast][data-type="success"]')?.textContent).toContain(
        'Credenciais válidas.',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ações para Login com Google' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desligar' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/superadmin/integrations/google/enabled', { enabled: false }),
    );
  });

  it('suporte consulta e testa, mas não liga nem desliga', async () => {
    auth.role = 'SUPPORT';
    renderPage();
    await row('Fábrica de Cálculos');
    expect(screen.queryByRole('button', { name: 'Ações para Fábrica de Cálculos' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ações para Login com Google' }));
    expect(screen.getByRole('menuitem', { name: 'Testar conexão' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Desligar' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Configurar' })).toBeNull();
  });
});
