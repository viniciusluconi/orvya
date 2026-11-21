import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { OpenAiPanel } from './OpenAiPanel';
import type { OpenAiConfig } from './types';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'admin', platformRole: auth.role, platformAreas: ['OPERATIONS'], isPrimarySuperAdmin: false }, memberships: [] }),
}));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); auth.role = 'SUPER_ADMIN'; });

const CONFIG: OpenAiConfig = {
  enabled: false,
  configured: false,
  reviewsEnabled: true,
  api: { configured: false, keyMasked: null, keySource: null, lastTest: null },
  codex: { connected: false, account: null, connectedAt: null, refreshedAt: null, login: null, lastTest: null },
  models: [
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (recomendado)', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], api: true, codex: true },
    { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra (mais capaz, mais caro)', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], api: true, codex: true },
  ],
  efforts: [{ id: 'high', label: 'Alto (recomendado)' }],
  modelsCheckedAt: '2026-11-21',
  executor: { available: true, codexCli: 'codex-cli 0.171.0', checkedAt: '2026-11-21T10:00:00.000Z', task: null },
};

function renderPanel(config: OpenAiConfig = CONFIG, path = '/superadmin/integrations/openai') {
  const get = vi.spyOn(api, 'get').mockResolvedValue(config as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><FeedbackProvider><OpenAiPanel /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return { get };
}

describe('Integrações › OpenAI', () => {
  it('divide as conexões em abas e conecta a assinatura do ChatGPT pelo código de dispositivo', async () => {
    const waiting: OpenAiConfig = { ...CONFIG, codex: { ...CONFIG.codex, login: { taskId: 't1', status: 'waiting', url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345', expiresAt: '2026-11-21T10:15:00.000Z', error: null } } };
    const post = vi.spyOn(api, 'post').mockResolvedValue(waiting as never);
    const { get } = renderPanel();
    const tabs = await screen.findByRole('tablist', { name: 'Conexões da OpenAI' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Assinatura do ChatGPT (Codex CLI)', 'Chave de API']);
    expect(screen.getByText('codex-cli 0.171.0')).toBeTruthy();
    get.mockResolvedValue(waiting as never);
    fireEvent.click(screen.getByRole('button', { name: 'Conectar com o ChatGPT' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/integrations/openai/codex/login', {}));
    // Com o código na tela: o endereço da OpenAI, o código para digitar e o cancelamento.
    expect(await screen.findByText('ABCD-12345')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Abrir auth.openai.com/codex/device' }).getAttribute('href')).toBe('https://auth.openai.com/codex/device');
    expect(screen.getByRole('link', { name: 'Abrir auth.openai.com/codex/device' }).getAttribute('target')).toBe('_blank');
    const del = vi.spyOn(api, 'del').mockResolvedValue(CONFIG as never);
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/superadmin/integrations/openai/codex/login'));
  });

  it('conectada, mostra a conta e o plano, testa pelo executor e desconecta com confirmação', async () => {
    const connected: OpenAiConfig = { ...CONFIG, enabled: true, configured: true, codex: { ...CONFIG.codex, connected: true, account: { email: 'ana@exemplo.com.br', plan: 'Pro', accountId: 'acc' }, connectedAt: '2026-11-21T10:00:00.000Z', refreshedAt: '2026-11-21T10:00:00.000Z' } };
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true, taskId: 't2' } as never);
    renderPanel(connected);
    expect(await screen.findByText('ana@exemplo.com.br')).toBeTruthy();
    expect(screen.getByText('Pro')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Testar conexão' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/integrations/openai/test', { connection: 'codex' }));
    const del = vi.spyOn(api, 'del').mockResolvedValue(CONFIG as never);
    fireEvent.click(screen.getByRole('button', { name: 'Desconectar' }));
    const confirm = await screen.findByRole('dialog', { name: 'Desconectar o ChatGPT?' });
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Desconectar' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/superadmin/integrations/openai/codex'));
  });

  it('mostra a falha do login com o motivo e deixa tentar de novo', async () => {
    renderPanel({ ...CONFIG, codex: { ...CONFIG.codex, login: { taskId: 't1', status: 'failed', url: null, code: null, expiresAt: null, error: 'A OpenAI recusou o login por código de dispositivo.' } } });
    expect(await screen.findByText('A conexão com o ChatGPT não foi concluída')).toBeTruthy();
    expect(screen.getByText('A OpenAI recusou o login por código de dispositivo.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
  });

  it('salva, testa e remove a chave de API na aba própria, com o erro do servidor no campo', async () => {
    const saved: OpenAiConfig = { ...CONFIG, configured: true, api: { configured: true, keyMasked: '••••wxyz', keySource: 'db', lastTest: null } };
    const put = vi.spyOn(api, 'put').mockRejectedValueOnce(new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', { fieldErrors: [{ path: 'apiKey', message: 'Esta é uma chave da Anthropic: cadastre-a em Integrações › Anthropic.' }] }));
    const { get } = renderPanel(CONFIG, '/superadmin/integrations/openai?tab=api');
    const input = await screen.findByLabelText('Chave da API');
    fireEvent.change(input, { target: { value: 'sk-ant-errada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar chave' }));
    expect(await screen.findByText('Esta é uma chave da Anthropic: cadastre-a em Integrações › Anthropic.')).toBeTruthy();
    put.mockResolvedValueOnce(saved as never);
    get.mockResolvedValue(saved as never);
    fireEvent.change(input, { target: { value: 'sk-proj-chave-de-teste-1234567890wxyz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar chave' }));
    await waitFor(() => expect(put).toHaveBeenLastCalledWith('/superadmin/integrations/openai/api-key', { apiKey: 'sk-proj-chave-de-teste-1234567890wxyz' }));
    expect(await screen.findByText('Atual: ••••wxyz. Para trocar, informe a nova.')).toBeTruthy();
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true, detail: 'GPT-6.2 Sol disponível pela API da OpenAI.' } as never);
    fireEvent.click(screen.getByRole('button', { name: 'Testar chave' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/integrations/openai/test', { connection: 'api' }));
    const del = vi.spyOn(api, 'del').mockResolvedValue(CONFIG as never);
    fireEvent.click(screen.getByRole('button', { name: 'Remover chave' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Remover a chave da OpenAI?' })).getByRole('button', { name: 'Remover' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/superadmin/integrations/openai/api-key'));
  });

  it('avisa que a integração nasce desligada e que a assinatura só existe com as revisões', async () => {
    renderPanel({ ...CONFIG, configured: true, reviewsEnabled: false, api: { ...CONFIG.api, configured: true, keyMasked: '••••wxyz', keySource: 'db' } });
    expect(await screen.findByText('Integração desligada')).toBeTruthy();
    expect(screen.getByText('Assinatura do ChatGPT só com as revisões por IA')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Conectar com o ChatGPT' })).toBeNull();
  });

  it('suporte consulta sem alterar', async () => {
    auth.role = 'SUPPORT';
    renderPanel({ ...CONFIG, configured: true, api: { ...CONFIG.api, configured: true, keyMasked: '••••wxyz', keySource: 'db' } }, '/superadmin/integrations/openai?tab=api');
    const input = await screen.findByLabelText<HTMLInputElement>('Chave da API');
    expect(input.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Salvar chave' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remover chave' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Assinatura do ChatGPT (Codex CLI)' }));
    expect(await screen.findByText('Conexão')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Conectar com o ChatGPT' })).toBeNull();
  });
});
