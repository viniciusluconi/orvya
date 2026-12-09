import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { AdsConversionsPanel, type ConversionSettingsView } from './AdsConversionsPanel';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'sa', platformRole: 'SUPER_ADMIN', platformAreas: ['PLATFORM'], isPrimarySuperAdmin: true },
    features: {},
  }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  vi.restoreAllMocks();
});

const names = {
  cadastro: 'Orvya - Cadastro',
  teste_iniciado: 'Orvya - Início do teste',
  processos_importados: 'Orvya - Importação de processos',
  publicacao_tratada: 'Orvya - Primeira publicação tratada',
  pagamento_1: 'Orvya - Primeiro pagamento',
  renovacao: 'Orvya - Renovação',
};
const dest = { enabled: false, names, events: Object.keys(names) };
const google = {
  ...dest,
  fileUser: '',
  hasFilePassword: false,
  mode: 'FILE',
  customerId: '4043173603',
  loginCustomerId: '',
  authType: 'SERVICE_ACCOUNT',
  serviceAccountEmail: '',
  hasServiceAccount: false,
  oauthClientId: '',
  hasOauthClientSecret: false,
  hasOauthRefreshToken: false,
  actions: {},
  userData: true,
  consent: '',
  apiReady: false,
  lastTest: null,
};
const VIEW = {
  policyPublishedAt: null,
  google,
  microsoft: { ...dest, fileUser: '', hasFilePassword: false },
  meta: { ...dest, datasetId: '', hasToken: false, testEventCode: '', onlyAdClicks: true },
  events: names,
} as unknown as ConversionSettingsView;

function renderPanel(view: ConversionSettingsView, entry = '/superadmin/acquisition/conversions') {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path === '/superadmin/acquisition/conversions'
        ? {
            items: [],
            summary: {
              byDestination: {},
              dueNow: 0,
              failedLastWeek: 0,
              googleMode: 'FILE',
              googleApiEnabled: false,
            },
          }
        : view) as never,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <FeedbackProvider>
          <AdsConversionsPanel />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('nasce desligado, explica a importação programada e manda a senha só quando preenchida', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue(VIEW as never);
  renderPanel(VIEW);
  expect(
    await screen.findByText(/Ligue um destino só depois de publicar a Política de Privacidade/),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Publicada em'), { target: { value: '2026-12-01' } });
  // A data digitada na Visão geral continua no formulário ao trocar de seção pelo menu lateral.
  fireEvent.click(
    within(screen.getByRole('navigation', { name: 'Seções das conversões de anúncios' })).getByRole(
      'button',
      { name: /^Google Ads/ },
    ),
  );
  expect(screen.getAllByText(/\/api\/v1\/marketing\/conversions\/google-ads\.csv/).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put).toHaveBeenCalled());
  const body = put.mock.calls[0][1] as { policyPublishedAt: string; google: Record<string, unknown> };
  expect(body.policyPublishedAt).toBe('2026-12-01');
  expect(body.google).not.toHaveProperty('filePassword');
  expect(body.google).not.toHaveProperty('serviceAccountJson');
  expect(body.google.mode).toBe('FILE');
});

it('no modo Data Manager API, manda a chave só quando colada, as ações de cada evento e testa com validateOnly', async () => {
  const api_ = {
    ...VIEW,
    google: {
      ...google,
      mode: 'API',
      hasServiceAccount: true,
      serviceAccountEmail: 'conversoes@orvya.iam.gserviceaccount.com',
      apiReady: true,
      actions: { cadastro: 'customers/4043173603/conversionActions/111' },
    },
  } as unknown as ConversionSettingsView;
  const put = vi.spyOn(api, 'put').mockResolvedValue(api_ as never);
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    ok: true,
    at: '2026-11-23T22:00:00.000Z',
    results: [
      {
        event: 'cadastro',
        action: '111',
        ok: true,
        message: 'Aceita na validação (nada foi gravado no Google).',
      },
    ],
  } as never);
  renderPanel(api_, '/superadmin/acquisition/conversions?secao=google');
  expect(
    await screen.findByText(
      /Desde 15\/06\/2026, integrações novas de conversões offline usam a Data Manager API/,
    ),
  ).toBeTruthy();
  expect(screen.getByText(/Definida \(conversoes@orvya\.iam\.gserviceaccount\.com\)/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Primeiro pagamento — "Orvya - Primeiro pagamento"/), {
    target: { value: '555' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put).toHaveBeenCalled());
  const body = put.mock.calls[0][1] as {
    google: Record<string, unknown> & { actions: Record<string, string> };
  };
  expect(body.google.mode).toBe('API');
  expect(body.google).not.toHaveProperty('serviceAccountJson');
  expect(body.google.actions).toMatchObject({
    cadastro: 'customers/4043173603/conversionActions/111',
    pagamento_1: '555',
    renovacao: '',
  });
  fireEvent.change(screen.getByLabelText('Chave JSON da conta de serviço'), {
    target: { value: '{"type":"service_account"}' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
  expect((put.mock.calls[1][1] as { google: Record<string, unknown> }).google.serviceAccountJson).toBe(
    '{"type":"service_account"}',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Testar no Google (validateOnly)' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/superadmin/integrations/ads-conversions/google/test', {}),
  );
});
