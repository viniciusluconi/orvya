import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import { SettingsTab } from './SettingsTab';
import type { CaptainSettingsView, OfficePolicyView } from './types';

const me = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/auth', () => ({ useMe: () => me.current }));
me.current = fixtures.me;
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  me.current = fixtures.me;
});

const SETTINGS: CaptainSettingsView = {
  keySource: 'settings',
  keyLast4: 'ab12',
  ready: true,
  lastError: null,
  lastErrorAt: null,
};

const POLICY: OfficePolicyView = {
  enabled: true,
  model: 'claude-sonnet-5-5',
  models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  effort: 'medium',
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  extraActionCents: 20,
  defaultIncludedActions: 100,
  defaultDocuments: 50,
  defaultAssistants: 3,
  plans: [
    {
      id: 'p1',
      code: 'essencial',
      name: 'Essencial',
      isActive: true,
      enabled: true,
      includedActions: 100,
      documents: 50,
      assistants: 3,
    },
  ],
};

function open(settings: Partial<CaptainSettingsView> = {}) {
  vi.spyOn(api, 'get').mockImplementation(
    async (path: string) =>
      (path.endsWith('/policy') ? { policy: POLICY } : { settings: { ...SETTINGS, ...settings } }) as never,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <SettingsTab />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('mostra os quatro últimos caracteres da chave salva e salva uma chave nova', async () => {
  open();
  expect(await screen.findByText('Configurado')).toBeTruthy();
  expect(screen.getByText('ab12')).toBeTruthy();
  const put = vi.spyOn(api, 'put').mockResolvedValue({ settings: SETTINGS } as never);
  fireEvent.change(screen.getByLabelText('Trocar a chave'), { target: { value: '  sk-ant-api03-nova  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/superadmin/captain/settings', { apiKey: 'sk-ant-api03-nova' }),
  );
});

it('o botão Testar confere a chave guardada', async () => {
  open();
  await screen.findByText('Configurado');
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    ok: true,
    message: 'A chave está válida: o Captain pode responder.',
    settings: SETTINGS,
  } as never);
  fireEvent.click(screen.getByRole('button', { name: 'Testar' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/captain/settings/test', {}));
});

it('sem chave, avisa que o Captain não responde e não deixa testar', async () => {
  open({ keySource: null, keyLast4: null, ready: false });
  expect(await screen.findByText('Sem chave')).toBeTruthy();
  expect(screen.getByText(/só responde depois que a chave for salva/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Testar' }).hasAttribute('disabled')).toBe(true);
});

it('mostra a recusa da chave quando a Anthropic a rejeitou', async () => {
  open({ lastError: 'A Anthropic recusou esta chave de API.', lastErrorAt: '2026-12-08T10:00:00Z' });
  expect(await screen.findByText(/A chave foi recusada/)).toBeTruthy();
});

it('salva o modelo, a inteligência e a franquia padrão sem mexer nos planos', async () => {
  open();
  const model = await screen.findByLabelText('Modelo');
  const put = vi.spyOn(api, 'put').mockResolvedValue({ policy: POLICY } as never);
  fireEvent.change(model, { target: { value: 'claude-opus-5-5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar opções' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/superadmin/captain/offices/policy', {
      enabled: true,
      model: 'claude-opus-5-5',
      effort: 'medium',
      extraActionCents: 20,
      defaultIncludedActions: 100,
      defaultDocuments: 50,
      defaultAssistants: 3,
    }),
  );
});
