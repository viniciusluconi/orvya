import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import { EngineTab } from './EngineTab';
import type { CaptainSettingsView } from './types';

const me = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/auth', () => ({ useMe: () => me.current }));
me.current = fixtures.me;
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); me.current = fixtures.me; });

const SETTINGS: CaptainSettingsView = {
  enabled: true,
  configured: true,
  keySource: 'settings',
  keyLast4: 'abcd',
  keyKind: 'API_KEY',
  codeTokenAvailable: true,
  serverLogin: false,
  chatgpt: { connected: false, email: null, plan: null, connectedAt: null, codexAvailable: true },
  officeProvider: 'ANTHROPIC',
  supportProvider: 'ANTHROPIC',
  ready: { ANTHROPIC: true, CHATGPT: false },
  environmentId: null,
  sessionBudgetCents: 100,
  monthlyLimitCents: 20000,
  models: ['claude-opus-5-5'],
};

function open(settings: Partial<CaptainSettingsView> = {}) {
  vi.spyOn(api, 'get').mockResolvedValue({ settings: { ...SETTINGS, ...settings }, monthCostCents: 0 } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><EngineTab /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

it('"Conectar com o Claude" salva o token do claude setup-token como credencial do motor', async () => {
  open({ keySource: null, keyLast4: null, keyKind: null });
  fireEvent.click(await screen.findByRole('button', { name: 'Conectar com o Claude' }));
  expect(screen.getByText('claude setup-token')).toBeTruthy();
  const put = vi.spyOn(api, 'put').mockResolvedValue({ settings: { ...SETTINGS, keyKind: 'CLAUDE_CODE', keyLast4: 'MOTR' }, monthCostCents: 0 } as never);
  fireEvent.change(screen.getByLabelText('Token do Claude Code'), { target: { value: ' sk-ant-oat01-teste-MOTR ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Conectar' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/captain/settings', { apiKey: 'sk-ant-oat01-teste-MOTR' }));
  expect(await screen.findByText(/Conectado pelo Claude, token terminado em/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Desconectar do Claude' })).toBeTruthy();
});

it('"Conectar com o ChatGPT" envia o auth.json do Codex e libera o ChatGPT nos seletores', async () => {
  open();
  const office = (await screen.findByLabelText('Amicus no app do escritório')) as HTMLSelectElement;
  expect((office.querySelector('option[value="CHATGPT"]') as HTMLOptionElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Conectar com o ChatGPT' }));
  const connected = { ...SETTINGS, chatgpt: { ...SETTINGS.chatgpt, connected: true, email: 'motor@orvya.com', plan: 'pro' }, ready: { ANTHROPIC: true, CHATGPT: true } };
  const put = vi.spyOn(api, 'put').mockResolvedValue({ settings: connected, monthCostCents: 0 } as never);
  fireEvent.change(screen.getByLabelText('Conteúdo do auth.json'), { target: { value: '{"tokens":{"access_token":"x"}}' } });
  fireEvent.click(screen.getByRole('button', { name: 'Conectar' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/captain/settings/chatgpt', { auth: '{"tokens":{"access_token":"x"}}' }));
  expect(await screen.findByText(/Conectado pela assinatura ChatGPT como motor@orvya.com/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Desconectar do ChatGPT' })).toBeTruthy();
  expect((office.querySelector('option[value="CHATGPT"]') as HTMLOptionElement).disabled).toBe(false);

  put.mockResolvedValue({ settings: { ...connected, supportProvider: 'CHATGPT' }, monthCostCents: 0 } as never);
  fireEvent.change(screen.getByLabelText('Atendimento (caixas de entrada)'), { target: { value: 'CHATGPT' } });
  await waitFor(() => expect(put).toHaveBeenLastCalledWith('/superadmin/captain/settings', { supportProvider: 'CHATGPT' }));
  expect(await screen.findByText(/os servidores MCP das caixas não são usados/)).toBeTruthy();
});
