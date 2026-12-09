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
  useMe: () => ({
    user: {
      id: 'admin',
      platformRole: auth.role,
      email: 'admin@example.test',
      platformAreas: ['PLATFORM', 'BILLING', 'OPERATIONS', 'CLIENTS'],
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
const OVERVIEW = [
  summary('storage', 'Armazenamento', { sourceLabel: 'Painel (S3)', detail: 'orvya-documentos' }),
  summary('google', 'Login com Google', {
    state: 'off',
    stateLabel: 'Desligada',
    source: null,
    sourceLabel: 'Não configurado',
    testable: false,
  }),
];
const CONFIGURED_GOOGLE = {
  overview: [
    summary('google', 'Login com Google', {
      state: 'error',
      stateLabel: 'Com erro',
      toggle: { enabled: false },
      lastTest: { ok: false, at: '2026-11-09T10:00:00Z', error: 'Credenciais recusadas pelo Google.' },
    }),
  ],
  integrations: {
    ...fixtures.integrations,
    google: {
      ...fixtures.integrations.google,
      source: 'db',
      clientId: 'cliente-orvya.apps.googleusercontent.com',
      secretMasked: '••••9876',
      lastTest: { ok: false, at: '2026-11-09T10:00:00Z', error: 'Credenciais recusadas pelo Google.' },
    },
  },
};

function renderPage(path: string, data: { overview?: IntegrationSummary[]; integrations?: unknown } = {}) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/superadmin/integrations/overview') return { items: data.overview ?? OVERVIEW } as never;
    if (url === '/superadmin/integrations') return (data.integrations ?? fixtures.integrations) as never;
    throw new Error(`GET inesperado: ${url}`);
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <Routes>
            <Route path="/superadmin/integrations/:key" element={<IntegrationDetailPage />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('detalhe da integração', () => {
  it('abre a integração indicada no endereço, com a situação e a configuração na largura toda', async () => {
    renderPage('/superadmin/integrations/storage');
    await screen.findByRole('heading', { level: 3, name: 'Configuração' });
    const summaryCard = screen.getByRole('region', { name: 'Resumo' });
    expect(within(summaryCard).getByRole('heading', { level: 1, name: 'Armazenamento' })).toBeTruthy();
    expect(summaryCard.querySelector('[data-slot="entity-icon"]')).toBeNull();
    // O bucket aparece direto nas linhas do cartão, sem detalhe escondido.
    expect(screen.getByText('orvya-documentos')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Asaas (plataforma)' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Integrações' }).getAttribute('href')).toBe(
      '/superadmin/integrations',
    );
    // Os cartões só informativos ("Saúde da conexão", "Como funciona") saíram: a situação fica no cabeçalho.
    expect(screen.queryByRole('region', { name: 'Como funciona' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Saúde da conexão' })).toBeNull();
    cleanup();
    renderPage('/superadmin/integrations/google');
    await screen.findByRole('heading', { level: 3, name: 'Configuração' });
    expect(screen.getByRole('heading', { level: 1, name: 'Login com Google' })).toBeTruthy();
    expect(screen.queryByText('orvya-documentos')).toBeNull();
    // A situação fica numa só fonte (o selo do cabeçalho); o cartão não repete outro selo.
    expect(screen.getAllByText('Desligada', { selector: '[data-slot="badge"]' })).toHaveLength(1);
    expect(screen.getByText('Não configurado')).toBeTruthy();
  });

  it('endereço de integração desconhecida mostra a página não encontrada', async () => {
    renderPage('/superadmin/integrations/desconhecida');
    expect(await screen.findByRole('heading', { name: 'Página não encontrada' })).toBeTruthy();
  });

  it('mostra o resultado do teste no mesmo aviso, sem selo repetido no cartão', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    renderPage('/superadmin/integrations/storage');
    await screen.findByRole('heading', { level: 3, name: 'Configuração' });
    // O cartão tem o próprio teste; o cabeçalho não duplica o botão.
    expect(screen.queryByRole('button', { name: 'Testar conexão' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Testar' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/superadmin/integrations/storage/test', undefined),
    );
    // O desfecho substitui o aviso "processando" do mesmo teste.
    await waitFor(() =>
      expect(document.querySelector('[data-sonner-toast][data-type="success"]')?.textContent).toContain(
        'Teste concluído com sucesso.',
      ),
    );
    expect(document.querySelector('[data-sonner-toast][data-type="loading"]')).toBeNull();
    expect(screen.queryByText('Conexão verificada')).toBeNull();
  });

  it('mantém os comandos de alteração ocultos para suporte', async () => {
    auth.role = 'SUPPORT';
    renderPage('/superadmin/integrations/storage');
    await screen.findByRole('heading', { level: 3, name: 'Configuração' });
    for (const name of ['Alterar Amazon S3', 'Voltar ao MinIO', 'Copiar arquivos do MinIO', 'Testar'])
      expect(screen.queryByRole('button', { name }), name).toBeNull();
    cleanup();
    renderPage('/superadmin/integrations/google', CONFIGURED_GOOGLE);
    await screen.findByRole('heading', { level: 3, name: 'Configuração' });
    expect(screen.queryByRole('switch', { name: 'Ativa no painel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Configurar' })).toBeNull();
  });

  it('liga a integração pelo cabeçalho e destaca a falha do último teste', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    renderPage('/superadmin/integrations/google', CONFIGURED_GOOGLE);
    await screen.findByRole('heading', { level: 3, name: 'Configuração' });
    const summaryCard = screen.getByRole('region', { name: 'Resumo' });
    expect(within(summaryCard).getByText('Credenciais recusadas pelo Google.')).toBeTruthy();
    const toggle = within(summaryCard).getByRole('switch', { name: 'Ativa no painel' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/superadmin/integrations/google/enabled', { enabled: true }),
    );
    await waitFor(() =>
      expect(document.querySelector('[data-sonner-toast][data-type="success"]')?.textContent).toContain(
        'Integração ligada.',
      ),
    );
  });

  it('ODSign: mostra o aplicativo, os endereços do oauth:client e salva sem pedir de novo o segredo guardado', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    const odsign = {
      source: 'db',
      enabled: true,
      active: true,
      clientId: 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56',
      secretMasked: '••••a1b2',
      eventsSecretMasked: '••••c3d4',
      redirectUri: 'https://app.orvya.test/api/v1/odsign/oauth/callback',
      eventsUrl: 'https://app.orvya.test/api/v1/webhooks/odsign',
      odsignUrl: 'https://app.odsign.test',
      scopes: ['account:read', 'envelopes:read', 'envelopes:write', 'documents:read'],
      lastTest: null,
      events: { lastReceivedAt: null, failed24h: 0 },
      connections: { active: 3, reconnect: 1 },
    };
    renderPage('/superadmin/integrations/odsign', {
      overview: [summary('odsign', 'ODSign')],
      integrations: { ...fixtures.integrations, odsign },
    });
    await screen.findByRole('heading', { level: 3, name: 'Configuração' });
    expect(screen.queryByRole('switch', { name: 'Ativa no painel' })).toBeNull();
    expect(screen.getByText('https://app.orvya.test/api/v1/odsign/oauth/callback')).toBeTruthy();
    expect(screen.getByText('https://app.orvya.test/api/v1/webhooks/odsign')).toBeTruthy();
    expect(screen.getByText('••••a1b2')).toBeTruthy();
    expect(screen.getByText('account:read, envelopes:read, envelopes:write, documents:read')).toBeTruthy();
    const offices = screen.getByRole('region', { name: 'Escritórios e eventos' });
    expect(within(offices).getByText('3')).toBeTruthy();
    expect(within(offices).getByText('Nenhum ainda')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Configurar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Configurar o aplicativo do ODSign' });
    expect(within(dialog).getByText(/php artisan oauth:client/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/superadmin/integrations/odsign', {
        clientId: 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56',
        clientSecret: null,
        eventsSecret: null,
      }),
    );
  });
});
