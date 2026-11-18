import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { AdsConversionsPanel, type ConversionSettingsView } from './AdsConversionsPanel';

vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'sa', platformRole: 'SUPER_ADMIN', platformAreas: ['PLATFORM'], isPrimarySuperAdmin: true }, features: {} }) }));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((c) => c.clear()); vi.restoreAllMocks(); });

const names = { cadastro: 'Orvya - Cadastro', teste_iniciado: 'Orvya - Teste iniciado', processos_importados: 'Orvya - Processos importados', publicacao_tratada: 'Orvya - Primeira publicação tratada', pagamento_1: 'Orvya - Primeiro pagamento', renovacao: 'Orvya - Renovação' };
const dest = { enabled: false, names, events: Object.keys(names) };
const VIEW = { policyPublishedAt: null, google: { ...dest, fileUser: '', hasFilePassword: false }, microsoft: { ...dest, fileUser: '', hasFilePassword: false }, meta: { ...dest, datasetId: '', hasToken: false, testEventCode: '', onlyAdClicks: true }, events: names } as unknown as ConversionSettingsView;

it('nasce desligado, explica a importação programada e manda a senha só quando preenchida', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/superadmin/acquisition/conversions' ? { items: [] } : VIEW) as never);
  const put = vi.spyOn(api, 'put').mockResolvedValue(VIEW as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><FeedbackProvider><AdsConversionsPanel /></FeedbackProvider></QueryClientProvider>);
  expect(await screen.findByText(/Ligue um destino só depois de publicar a Política de Privacidade/)).toBeTruthy();
  expect(screen.getAllByText(/\/api\/v1\/marketing\/conversions\/google-ads\.csv/).length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText('Publicada em'), { target: { value: '2026-12-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put).toHaveBeenCalled());
  const body = put.mock.calls[0][1] as { policyPublishedAt: string; google: Record<string, unknown> };
  expect(body.policyPublishedAt).toBe('2026-12-01');
  expect(body.google).not.toHaveProperty('filePassword');
});
