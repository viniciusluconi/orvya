import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { AnthropicPanel } from './AnthropicPanel';
import type { AnthropicConfig } from './types';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'admin', platformRole: auth.role, platformAreas: ['OPERATIONS'], isPrimarySuperAdmin: false }, memberships: [] }),
}));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); auth.role = 'SUPER_ADMIN'; });

const CONFIG: AnthropicConfig = {
  enabled: true,
  configured: true,
  mode: 'api',
  model: 'claude-sonnet',
  effort: 'medium',
  apiKeyMasked: '••••abcd',
  oauthTokenMasked: null,
  apiKeySource: 'db',
  oauthTokenSource: null,
  models: [
    { id: 'claude-sonnet', label: 'Claude Sonnet', efforts: ['low', 'medium', 'high'], fallback: false },
    { id: 'claude-opus', label: 'Claude Opus', efforts: ['high', 'max'], fallback: false },
    { id: 'claude-mini', label: 'Claude Mini', efforts: ['low', 'medium'], fallback: false },
  ],
  efforts: [{ id: 'low', label: 'Baixo' }, { id: 'medium', label: 'Médio' }, { id: 'high', label: 'Alto' }, { id: 'max', label: 'Máximo' }],
  modes: [
    { id: 'api', label: 'API da Anthropic', description: 'chave da API, cobrada por uso' },
    { id: 'claude_code', label: 'Claude Code', description: 'token da assinatura' },
  ],
  lastTest: null,
  executor: { available: true, claudeCli: null, checkedAt: null },
};

function renderPanel(config: AnthropicConfig = CONFIG) {
  vi.spyOn(api, 'get').mockResolvedValue(config);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><AnthropicPanel /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

const select = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });
const options = (name: string) => within(select(name)).getAllByRole('option').map((option) => option.textContent);

describe('Anthropic das revisões por IA', () => {
  it('só oferece os esforços aceitos pelo modelo escolhido', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    renderPanel();
    await screen.findByRole('combobox', { name: 'Esforço' });
    expect(select('Modelo').value).toBe('claude-sonnet');
    expect(options('Esforço')).toEqual(['Baixo', 'Médio', 'Alto']);
    expect(select('Esforço').value).toBe('medium');
    // O Opus não aceita "médio": o esforço passa para o alto, o mínimo das revisões.
    fireEvent.change(select('Modelo'), { target: { value: 'claude-opus' } });
    expect(options('Esforço')).toEqual(['Alto', 'Máximo']);
    await waitFor(() => expect(select('Esforço').value).toBe('high'));
    fireEvent.change(select('Esforço'), { target: { value: 'max' } });
    // De volta ao Sonnet, o "máximo" deixa de valer e o esforço volta ao alto.
    fireEvent.change(select('Modelo'), { target: { value: 'claude-sonnet' } });
    expect(options('Esforço')).toEqual(['Baixo', 'Médio', 'Alto']);
    await waitFor(() => expect(select('Esforço').value).toBe('high'));
    // Um esforço aceito pelos dois modelos é mantido na troca.
    fireEvent.change(select('Esforço'), { target: { value: 'high' } });
    fireEvent.change(select('Modelo'), { target: { value: 'claude-opus' } });
    expect(select('Esforço').value).toBe('high');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/integrations/anthropic', { mode: 'api', model: 'claude-opus', effort: 'high' }));
    // Modelo que não aceita o alto: o esforço passa para o primeiro aceito por ele.
    fireEvent.change(select('Modelo'), { target: { value: 'claude-mini' } });
    expect(options('Esforço')).toEqual(['Baixo', 'Médio']);
    await waitFor(() => expect(select('Esforço').value).toBe('low'));
  });

  it('mostra o erro do servidor no campo e mantém a escolha', async () => {
    vi.spyOn(api, 'put').mockRejectedValue(new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', { fieldErrors: [{ path: 'effort', message: 'Este modelo não aceita o esforço escolhido.' }] }));
    renderPanel();
    await screen.findByRole('combobox', { name: 'Esforço' });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Este modelo não aceita o esforço escolhido.')).toBeTruthy();
    expect(select('Esforço').value).toBe('medium');
  });

  it('no modo Claude Code pede o token da assinatura e avisa quando o executor não tem a linha de comando', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    renderPanel();
    expect(await screen.findByLabelText('Chave da API')).toBeTruthy();
    expect(screen.queryByText('Claude Code indisponível no executor')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /^Claude Code/ }));
    expect(screen.queryByLabelText('Chave da API')).toBeNull();
    expect(screen.getByText('Claude Code indisponível no executor')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Token da assinatura (Claude Code)'), { target: { value: 'token-de-teste' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/integrations/anthropic', { mode: 'claude_code', model: 'claude-sonnet', effort: 'medium', oauthToken: 'token-de-teste' }));
  });

  it('suporte consulta a configuração sem alterar', async () => {
    auth.role = 'SUPPORT';
    renderPanel();
    await screen.findByRole('combobox', { name: 'Esforço' });
    expect(select('Modelo').disabled).toBe(true);
    expect(select('Esforço').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remover credenciais' })).toBeNull();
  });
});
