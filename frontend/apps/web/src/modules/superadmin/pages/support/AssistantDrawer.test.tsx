import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { AssistantDrawer, assistantState, usd } from './AssistantDrawer';
import SupportPage from './SupportPage';
import type { AssistantStatus, AssistantView, SupportList, SupportRow } from './types';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'me', name: 'Ana', platformRole: 'SUPER_ADMIN', platformAreas: ['CLIENTS', 'PLATFORM'], isPrimarySuperAdmin: false }, memberships: [], features: { support: true } }),
}));
vi.mock('@/pages/NotFoundPage', () => ({ default: () => 'Página não encontrada' }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const STATUS: AssistantStatus = { enabled: true, ready: true, issues: [], paused: false, active: true, model: 'claude-opus-5-5', modelLabel: 'Claude Opus 5.5', effort: 'medium', dailyBudgetUsd: 5, spentToday: 0.42 };
const VIEW: AssistantView = {
  settings: { enabled: false, model: null, effort: 'medium', dailyBudgetUsd: 5, instructions: '' },
  status: { ...STATUS, enabled: false, active: false },
  stats: {
    days: 30, today: 0.42, cost: 12.5, calls: 310, discarded: 4, errors: 1, cacheReadShare: 0.82, closed: 50, resolvedWithoutTeam: 38, resolutionConfirmed: 30,
    resolutionPresumed: 12, reopened: 3, ratingAverage: 4.6, ratings: 20, ratingsHigh: 18, costPerClosed: 0.25, costPerResolved: 0.3289, pricesCheckedAt: '2026-11-13',
  },
  reference: { pages: 20, areas: 20, generatedAt: '2026-11-13T07:20:00.000Z', tokens: 28500, mode: 'inline', promptVersion: 1 },
  integrationModel: 'claude-opus-5-5',
  models: [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (recomendado)', efforts: ['low', 'medium', 'high'] },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (mais econômico)', efforts: ['low', 'medium', 'high'] },
  ],
  efforts: [{ id: 'low', label: 'Baixo (mais rápido e econômico)' }, { id: 'medium', label: 'Médio (recomendado)' }, { id: 'high', label: 'Alto' }],
  defaults: { effort: 'medium', dailyBudgetUsd: 5 },
  maxInstructions: 4000,
  pricesCheckedAt: '2026-11-13',
};

function renderDrawer(view: AssistantView = VIEW, canEdit = true) {
  const get = vi.spyOn(api, 'get').mockResolvedValue(view as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onClose = vi.fn();
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><AssistantDrawer canEdit={canEdit} onClose={onClose} /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return { get, onClose };
}

describe('Atendimento › Assistente de IA', () => {
  it('situação em poucas palavras e dólar com as casas do custo por atendimento', () => {
    expect(assistantState(undefined).label).toBe('desligado');
    expect(assistantState({ ...STATUS, ready: false, issues: ['x'] })).toEqual({ label: 'não pronto', tone: 'warning' });
    expect(assistantState({ ...STATUS, paused: true, active: false }).label).toBe('pausado até amanhã');
    expect(assistantState(STATUS)).toEqual({ label: 'ligado', tone: 'success' });
    expect(usd(0.3289)).toMatch(/US\$\s?0,3289/);
    expect(usd(12.5)).toMatch(/US\$\s?12,50/);
    expect(usd(null)).toBeNull();
  });

  it('mostra os números dos últimos 30 dias, os custos e a referência do produto', async () => {
    renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Assistente de IA' }));
    expect(await dialog.findByText('Últimos 30 dias')).toBeTruthy();
    expect(dialog.getByText('Resolvidos sem a equipe').nextSibling?.textContent).toBe('38');
    expect(dialog.getByText('Nota média').nextSibling?.textContent).toBe('4,6 de 5 · 20 notas, 18 com 4 ou 5');
    expect(dialog.getByText('Cache lido').nextSibling?.textContent).toBe('82% da entrada');
    expect(dialog.getByText('Por atendimento resolvido sem a equipe').nextSibling?.textContent).toMatch(/0,3289/);
    expect(dialog.getByText('Nas instruções').nextSibling?.textContent).toBe('inteira (28.500 tokens)');
    expect(dialog.getByText(/conferida em 13\/11\/2026/)).toBeTruthy();
  });

  it('ligar pede a confirmação das verificações e salva modelo, esforço, teto e orientações', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ ...VIEW, settings: { ...VIEW.settings, enabled: true }, status: STATUS } as never);
    const { onClose } = renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Assistente de IA' }));
    fireEvent.click(await dialog.findByRole('switch', { name: /Responder as conversas do atendimento automático/ }));
    fireEvent.change(dialog.getByLabelText('Modelo'), { target: { value: 'claude-haiku-5-5' } });
    fireEvent.change(dialog.getByLabelText('Esforço'), { target: { value: 'low' } });
    fireEvent.change(dialog.getByLabelText('Teto diário de gasto (US$)'), { target: { value: '2,5' } });
    fireEvent.change(dialog.getByLabelText('Orientações da equipe'), { target: { value: '  Em dezembro, o suporte para no dia 25.  ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    const confirm = await screen.findByRole('dialog', { name: 'Ligar o assistente de IA?' });
    expect(within(confirm).getByText(/php artisan orvya:assistant-eval/)).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ligar o assistente' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/assistant', { enabled: true, model: 'claude-haiku-5-5', effort: 'low', dailyBudgetUsd: 2.5, instructions: 'Em dezembro, o suporte para no dia 25.' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('troca o provedor para a OpenAI, com os modelos dela, sempre pela chave de API', async () => {
    const providers: NonNullable<AssistantView['providers']> = [
      { id: 'anthropic', label: 'Anthropic', integration: 'anthropic', defaultModel: 'claude-opus-5-5', models: VIEW.models },
      { id: 'openai', label: 'OpenAI', integration: 'openai', defaultModel: 'gpt-6.2-sol', models: [
        { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (recomendado)', efforts: ['low', 'medium', 'high'] },
        { id: 'gpt-6-luna', label: 'GPT-6 Luna (mais econômico)', efforts: ['low', 'medium', 'high'] },
      ] },
    ];
    const view: AssistantView = { ...VIEW, providers, settings: { ...VIEW.settings, enabled: true, provider: 'anthropic' }, status: { ...STATUS, provider: 'anthropic', providerLabel: 'Anthropic' }, openaiPricesCheckedAt: '2026-11-21' };
    const put = vi.spyOn(api, 'put').mockResolvedValue(view as never);
    renderDrawer(view);
    const dialog = within(await screen.findByRole('dialog', { name: 'Assistente de IA' }));
    const provider = await dialog.findByLabelText<HTMLSelectElement>('Provedor de IA');
    expect(dialog.getByText('Provedor').nextSibling?.textContent).toBe('Anthropic (chave de API)');
    fireEvent.change(provider, { target: { value: 'openai' } });
    const model = dialog.getByLabelText<HTMLSelectElement>('Modelo');
    expect(model.value).toBe('');
    expect(within(model).getAllByRole('option').map((o) => o.textContent)).toEqual(['O recomendado: GPT-6.2 Sol', 'GPT-6.2 Sol (recomendado)', 'GPT-6 Luna (mais econômico)']);
    expect(dialog.getByText(/nunca pela assinatura \(Codex CLI\)/)).toBeTruthy();
    fireEvent.change(model, { target: { value: 'gpt-6-luna' } });
    expect(dialog.getByText(/pela da OpenAI conferida em 21\/11\/2026/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/assistant', { enabled: true, provider: 'openai', model: 'gpt-6-luna', effort: 'medium', dailyBudgetUsd: 5, instructions: null }));
  });

  it('teto inválido não chega ao servidor, e o erro do campo aparece', async () => {
    const put = vi.spyOn(api, 'put');
    renderDrawer({ ...VIEW, settings: { ...VIEW.settings, enabled: true }, status: STATUS });
    const dialog = within(await screen.findByRole('dialog', { name: 'Assistente de IA' }));
    fireEvent.change(await dialog.findByLabelText('Teto diário de gasto (US$)'), { target: { value: 'cinco' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    expect(await dialog.findByText('Informe o teto em dólares.')).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
  });

  it('diz o que falta quando não está pronto e o teto atingido; sem platform.write, só leitura', async () => {
    renderDrawer({ ...VIEW, settings: { ...VIEW.settings, enabled: true }, status: { ...STATUS, ready: false, active: false, issues: ['Cadastre a chave de API em Integrações › Anthropic.'] } }, false);
    const dialog = within(await screen.findByRole('dialog', { name: 'Assistente de IA' }));
    expect(await dialog.findByText('O assistente ainda não responde')).toBeTruthy();
    expect(dialog.getByText('Cadastre a chave de API em Integrações › Anthropic.')).toBeTruthy();
    expect((dialog.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
    expect((dialog.getByRole('switch') as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    renderDrawer({ ...VIEW, settings: { ...VIEW.settings, enabled: true }, status: { ...STATUS, paused: true, active: false, spentToday: 5.2 } });
    expect(await screen.findByText('Teto do dia atingido')).toBeTruthy();
  });

  it('a lista mostra a situação, abre o painel, e as conversas automáticas aparecem como Assistente de IA', async () => {
    const row: SupportRow = {
      id: 'c1', channel: 'WHATSAPP', title: 'Maria Silva', phone: '+55 45 99182-7364', username: null, preview: 'Oi', direction: 'IN', lastMessageAt: '2026-11-13T12:00:00.000000Z',
      unread: 0, mode: 'AI', waiting: false, assignee: null, windowOpen: true, verified: false, tenants: [], portal: [], rating: null, closed: false, hasInbound: true,
    };
    const list: SupportList = { conversations: [row], more: false, counts: { waiting: 0, mine: 0, unread: 0, attention: 0 }, quickReplies: [], hours: 'dias úteis, das 9h às 18h', channel: { ready: true, reason: null }, assistant: STATUS };
    const get = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/superadmin/support/conversations') return list as never;
      if (url === '/superadmin/support/assistant') return { ...VIEW, settings: { ...VIEW.settings, enabled: true }, status: STATUS } as never;
      throw new Error(`consulta inesperada: ${url}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/superadmin/support']}><FeedbackProvider><SupportPage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
    const rows = within(await screen.findByRole('list', { name: 'Conversas' }));
    expect(await rows.findByText('Assistente de IA')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Opções do atendimento' }));
    const button = await screen.findByRole('menuitem', { name: /Assistente de IA\s*ligado/ });
    fireEvent.click(button);
    expect(await screen.findByRole('dialog', { name: 'Assistente de IA' })).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/superadmin/support/assistant', undefined, expect.anything());
  });
});
