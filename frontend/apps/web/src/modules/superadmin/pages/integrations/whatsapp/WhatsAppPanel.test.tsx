import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import type { WhatsAppConfig, WhatsAppOverview } from './types';
import { WhatsAppPanel } from './WhatsAppPanel';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'admin', platformRole: 'SUPER_ADMIN', platformAreas: ['PLATFORM'], isPrimarySuperAdmin: false }, memberships: [], features: {} }),
}));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

// Nada aqui é credencial de verdade: os valores existem só para conferir o mascaramento.
const VERIFY = 'valor-de-teste-do-token-de-verificacao';
const CONFIG: WhatsAppConfig = {
  enabled: true, configured: true, ready: true, apiVersion: 'v27.0', defaultVersion: 'v27.0',
  fields: {
    token: { source: 'db', env: 'WHATSAPP_TOKEN', masked: '••••1234' },
    wabaId: { source: 'db', env: 'WHATSAPP_WABA_ID', value: '111222333' },
    phoneNumberId: { source: 'db', env: 'WHATSAPP_PHONE_NUMBER_ID', value: '444555666' },
    appId: { source: null, env: 'WHATSAPP_APP_ID', value: null },
    appSecret: { source: 'env', env: 'WHATSAPP_APP_SECRET', masked: 'Definido no servidor' },
    verifyToken: { source: 'db', env: 'WHATSAPP_VERIFY_TOKEN', masked: '••••acao' },
    apiVersion: { source: 'default', env: 'WHATSAPP_API_VERSION', value: 'v27.0' },
  },
  appReady: true, webhookUrl: 'https://app.orvya.net/api/v1/webhooks/whatsapp', lastTest: null,
};
const OVERVIEW: WhatsAppOverview = {
  configured: true, enabled: true, appReady: true, apiVersion: 'v27.0',
  snapshot: { fetchedAt: '2026-11-13T10:00:00Z', error: null, stale: false, events: [], templatesSyncedAt: null },
  account: { id: '111222333', name: 'Orvya', reviewStatus: 'APPROVED', businessVerification: 'PENDING', health: 'AVAILABLE', messagingLimit: 'TIER_250', currency: 'BRL' },
  verificationPending: true,
  token: { valid: true, expiresAt: 0, scopesMissing: [], error: null },
  numbers: [
    { id: '444555666', displayPhoneNumber: '+55 41 3000-0000', verifiedName: 'Orvya', qualityRating: 'GREEN', nameStatus: 'APPROVED', status: 'CONNECTED', codeVerificationStatus: 'VERIFIED', messagingLimit: 'TIER_250', accountMode: 'LIVE', healthStatus: 'AVAILABLE', webhookOverride: null, inUse: true },
    { id: '777000111', displayPhoneNumber: '+55 41 3000-0001', verifiedName: 'Orvya Suporte', qualityRating: 'UNKNOWN', nameStatus: 'APPROVED', status: 'CONNECTED', codeVerificationStatus: 'VERIFIED', messagingLimit: 'TIER_250', accountMode: 'LIVE', healthStatus: 'AVAILABLE', webhookOverride: null, inUse: false },
  ],
  webhook: { url: CONFIG.webhookUrl, verifyTokenMasked: '••••acao', subscribed: true, wabaOverride: null, phoneOverride: null, pointsHere: false, lastAt: null, lastField: null, failures: [], fields: ['messages', 'message_template_status_update'], modes: ['phone', 'waba', 'app'] },
  templates: { approved: 0, pending: 0, total: 0 },
  steps: { credentials: true, tested: true, connected: true, webhook: false, templates: false },
};

function renderPanel(tab: 'overview' | 'connection' = 'connection', overview: WhatsAppOverview = OVERVIEW) {
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/superadmin/integrations/whatsapp') return CONFIG as never;
    if (url === '/superadmin/integrations/whatsapp/overview') return overview as never;
    throw new Error(`consulta inesperada: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/superadmin/integrations/whatsapp${tab === 'overview' ? '' : `?tab=${tab}`}`]}><FeedbackProvider><WhatsAppPanel /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

describe('Integrações › WhatsApp', () => {
  it('nunca mostra os segredos e respeita o que está no servidor', async () => {
    renderPanel();
    const token = await screen.findByLabelText<HTMLInputElement>('Token de acesso');
    expect(token.value).toBe('');
    expect(token.placeholder).toBe('••••1234');
    const secret = screen.getByLabelText<HTMLInputElement>('Segredo do app');
    expect(secret.disabled).toBe(true);
    expect(screen.getByText('Definido no servidor (WHATSAPP_APP_SECRET).')).toBeTruthy();
    expect(document.body.textContent).not.toContain(VERIFY);
  });

  it('salva só o que mudou e copia o token de verificação sem mostrar na tela', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderPanel();
    fireEvent.change(await screen.findByLabelText('ID do app'), { target: { value: '777888999' } });
    const put = vi.spyOn(api, 'put').mockResolvedValue({ ...CONFIG, fields: { ...CONFIG.fields, appId: { source: 'db', env: 'WHATSAPP_APP_ID', value: '777888999' } } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/integrations/whatsapp', { appId: '777888999' }));

    const post = vi.spyOn(api, 'post').mockResolvedValue({ verifyToken: VERIFY });
    const webhook = within(screen.getByRole('region', { name: 'Webhook' }));
    fireEvent.click(webhook.getAllByRole('button', { name: /Copiar/ })[1]);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/integrations/whatsapp/verify-token'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(VERIFY));
    expect(document.body.textContent).not.toContain(VERIFY);
  });

  it('visão geral: verificação pendente, passos que faltam e escolher o número que envia', async () => {
    renderPanel('overview');
    expect(await screen.findByText(/Verificação da empresa na Meta: em análise/)).toBeTruthy();
    expect(screen.getByText('3. Receber os eventos (webhook)')).toBeTruthy();
    expect(screen.getByText('Envia as mensagens')).toBeTruthy();
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ...OVERVIEW, numbers: OVERVIEW.numbers.map((n) => ({ ...n, inUse: n.id === '777000111' })) });
    fireEvent.click(screen.getByRole('button', { name: 'Usar este' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/integrations/whatsapp/numbers/777000111/use'));
  });

  it('visão geral: registra com o PIN o número que envia quando a Meta mostra pendente', async () => {
    // Sem needsRegistration (API anterior): vale a situação diferente de Conectado.
    renderPanel('overview', { ...OVERVIEW, numbers: OVERVIEW.numbers.map((n) => (n.inUse ? { ...n, status: 'PENDING' } : n)), steps: { ...OVERVIEW.steps, connected: false } });
    expect(await screen.findByText('2. Registrar o número na Cloud API')).toBeTruthy();
    expect(screen.getByText('Falta registrar na Cloud API')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Registrar' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Registrar o número' }));
    const dialog = within(await screen.findByRole('dialog'));
    const confirm = dialog.getByRole<HTMLButtonElement>('button', { name: 'Registrar' });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText('PIN'), { target: { value: '12a3456' } });
    expect(confirm.disabled).toBe(false);
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ...OVERVIEW, numbers: OVERVIEW.numbers.map((n) => ({ ...n, needsRegistration: false })) });
    fireEvent.click(confirm);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/integrations/whatsapp/numbers/444555666/register', { pin: '123456' }));
    expect(await screen.findByText('Número registrado na Cloud API: as mensagens enviadas para ele chegam ao Atendimento.')).toBeTruthy();
    expect(screen.queryByText('Falta registrar na Cloud API')).toBeNull();
  });
});
