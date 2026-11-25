import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ReviewBlockers, reviewBlockReason, StartReviewButton } from './reviewActions';
import { HistoryTab } from './HistoryTab';
import type { ReviewCatalog, ReviewRow, ReviewTarget } from './reviewTypes';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN', areas: ['OPERATIONS'] as string[] }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'admin', platformRole: auth.role, platformAreas: auth.areas, isPrimarySuperAdmin: false }, memberships: [] }),
}));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); auth.role = 'SUPER_ADMIN'; auth.areas = ['OPERATIONS']; });

const target = (key: string, name: string, extra: Partial<ReviewTarget> = {}): ReviewTarget => ({ key, kind: 'module', name, scope: `app/Modules/${name}`, docPath: `docs/integridade/${key}.md`, lastReview: null, ...extra });
const FINANCIAL = target('module.financial', 'Financeiro');
const CATALOG: ReviewCatalog = { targets: [FINANCIAL, target('integration.smtp', 'E-mail', { kind: 'integration' })], blockers: [], running: null, settings: { mode: 'api', model: 'claude-opus', modelLabel: 'Claude Opus', effort: 'high' } };
const future = new Date(Date.now() + 3 * 86_400_000).toISOString();

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider>{children}</FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

/** Desligado com motivo: `aria-disabled`, sem o `disabled` nativo, para o botão seguir alcançável pelo teclado. */
function isOff(button: HTMLElement) {
  return button.getAttribute('aria-disabled') === 'true' && !(button as HTMLButtonElement).disabled;
}

async function reasonOf(button: HTMLElement) {
  // O motivo fica na dica do próprio botão, que recebe o foco mesmo desligado.
  act(() => button.focus());
  expect(document.activeElement).toBe(button);
  return (await screen.findByRole('tooltip')).textContent;
}

describe('motivo do bloqueio da revisão', () => {
  it('explica por que não dá para revisar agora', () => {
    expect(reviewBlockReason(undefined, FINANCIAL)).toBe('Carregando…');
    expect(reviewBlockReason({ ...CATALOG, blockers: ['Configure a chave da Anthropic.'] }, FINANCIAL)).toBe('Indisponível: há pré-requisito pendente (veja o aviso acima).');
    expect(reviewBlockReason({ ...CATALOG, running: { id: 'r1', key: 'module.financial', status: 'RUNNING' } }, FINANCIAL)).toBe('Revisão em andamento');
    expect(reviewBlockReason({ ...CATALOG, running: { id: 'r1', key: 'integration.smtp', status: 'QUEUED' } }, FINANCIAL)).toBe('Outra revisão em andamento');
    const cooling = { ...FINANCIAL, lastReview: { id: 'r0', status: 'INTEGRO' as const, finishedAt: '2026-11-09T10:00:00Z', startedAt: '2026-11-09T09:00:00Z', availableAt: future } };
    expect(reviewBlockReason(CATALOG, cooling)).toBe(`Disponível a partir de ${dateTime(future)}`);
    expect(reviewBlockReason(CATALOG, { ...cooling, lastReview: { ...cooling.lastReview, availableAt: '2020-01-01T00:00:00Z' } })).toBeNull();
    expect(reviewBlockReason(CATALOG, FINANCIAL)).toBeNull();
  });
});

describe('botão Revisar', () => {
  it('fica desligado e mostra o pré-requisito pendente', async () => {
    const onStarted = vi.fn();
    wrap(<StartReviewButton target={FINANCIAL} catalog={{ ...CATALOG, blockers: ['Configure a chave da Anthropic.'] }} onStarted={onStarted} />);
    const button = screen.getByRole('button', { name: 'Revisar' });
    expect(isOff(button)).toBe(true);
    expect(await reasonOf(button)).toBe('Indisponível: há pré-requisito pendente (veja o aviso acima).');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('fica desligado enquanto outra revisão roda e até o intervalo mínimo passar', async () => {
    wrap(<StartReviewButton target={FINANCIAL} catalog={{ ...CATALOG, running: { id: 'r1', key: 'integration.smtp', status: 'RUNNING' } }} onStarted={vi.fn()} />);
    expect(await reasonOf(screen.getByRole('button', { name: 'Revisar' }))).toBe('Outra revisão em andamento');
    cleanup();
    const cooling = { ...FINANCIAL, lastReview: { id: 'r0', status: 'INTEGRO' as const, finishedAt: '2026-11-09T10:00:00Z', startedAt: '2026-11-09T09:00:00Z', availableAt: future } };
    wrap(<StartReviewButton target={cooling} catalog={CATALOG} onStarted={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Revisar' });
    expect(isOff(button)).toBe(true);
    expect(await reasonOf(button)).toBe(`Disponível a partir de ${dateTime(future)}`);
  });

  it('confirma o que a IA fará antes de colocar a revisão na fila', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'r9' });
    const onStarted = vi.fn();
    wrap(<StartReviewButton target={FINANCIAL} catalog={CATALOG} onStarted={onStarted} />);
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revisar módulo · Financeiro' });
    expect(within(dialog).getByText(/Nada é commitado, enviado ao GitHub ou publicado/)).toBeTruthy();
    expect(within(dialog).getByText('docs/integridade/module.financial.md')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Iniciar revisão' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/reviews', { key: 'module.financial' }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith('r9'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Revisar módulo · Financeiro' })).toBeNull());
  });

  it('escolhe a IA, o modelo e a força no modal e mostra o que falta nas indisponíveis', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'r10' });
    const models = (ids: string[], efforts: string[]) => ids.map((id) => ({ id, label: id.toUpperCase(), efforts }));
    const catalog: ReviewCatalog = {
      ...CATALOG,
      defaultProvider: 'codex',
      efforts: [{ id: 'low', label: 'Baixo' }, { id: 'medium', label: 'Médio' }, { id: 'high', label: 'Alto (recomendado)' }, { id: 'xhigh', label: 'Muito alto' }, { id: 'max', label: 'Máximo' }],
      providers: [
        { id: 'openai', label: 'ChatGPT', description: 'API da OpenAI', integration: 'openai', available: false, reason: 'Informe a chave de API em Integrações › OpenAI (aba Chave de API).', models: models(['gpt-sol'], ['low', 'high']), defaultModel: 'gpt-sol', defaultEffort: 'high' },
        { id: 'codex', label: 'Codex CLI', description: 'assinatura do ChatGPT', integration: 'openai', available: true, reason: null, models: [...models(['gpt-astra'], ['low', 'medium', 'high', 'xhigh', 'max']), ...models(['gpt-luna'], ['low', 'medium'])], defaultModel: 'gpt-astra', defaultEffort: 'high' },
        { id: 'api', label: 'Anthropic', description: 'API da Anthropic', integration: 'anthropic', available: true, reason: null, models: models(['claude-opus'], ['high', 'max']), defaultModel: 'claude-opus', defaultEffort: 'max' },
        { id: 'claude_code', label: 'Claude Code', description: 'assinatura Claude', integration: 'anthropic', available: false, reason: 'O executor de revisões não tem o Claude Code instalado.', models: models(['claude-opus'], ['high']), defaultModel: 'claude-opus', defaultEffort: 'high' },
      ],
    };
    wrap(<StartReviewButton target={FINANCIAL} catalog={catalog} onStarted={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Revisar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revisar módulo · Financeiro' });
    const radio = (name: RegExp) => within(dialog).getByRole('radio', { name });
    const select = (name: string) => within(dialog).getByRole<HTMLSelectElement>('combobox', { name });
    const options = (name: string) => within(select(name)).getAllByRole('option').map((o) => o.textContent);
    // A sugerida vem marcada; as indisponíveis ficam desligadas, com o que falta e o caminho.
    expect(radio(/^Codex CLI/).getAttribute('aria-checked')).toBe('true');
    expect(radio(/^ChatGPT/).hasAttribute('disabled')).toBe(true);
    expect(radio(/^Claude Code/).hasAttribute('disabled')).toBe(true);
    const missing = within(dialog).getByRole('list', { name: 'IAs indisponíveis' });
    expect(within(missing).getByText(/Informe a chave de API em Integrações › OpenAI/)).toBeTruthy();
    expect(within(missing).getByText(/não tem o Claude Code instalado/)).toBeTruthy();
    expect(within(missing).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['/superadmin/integrations/openai', '/superadmin/integrations/anthropic']);
    expect(select('Modelo').value).toBe('gpt-astra');
    expect(select('Força do raciocínio').value).toBe('high');
    expect(options('Força do raciocínio')).toEqual(['Baixo', 'Médio', 'Alto (recomendado)', 'Muito alto', 'Máximo']);
    fireEvent.change(select('Força do raciocínio'), { target: { value: 'max' } });
    // O Luna não aceita "máximo": a força passa para a mais forte que ele aceita.
    fireEvent.change(select('Modelo'), { target: { value: 'gpt-luna' } });
    expect(options('Força do raciocínio')).toEqual(['Baixo', 'Médio']);
    await waitFor(() => expect(select('Força do raciocínio').value).toBe('medium'));
    // Trocar de IA traz o modelo e a força sugeridos por ela.
    fireEvent.click(radio(/^Anthropic/));
    await waitFor(() => expect(select('Modelo').value).toBe('claude-opus'));
    expect(select('Força do raciocínio').value).toBe('max');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Iniciar revisão' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/reviews', { key: 'module.financial', provider: 'api', model: 'claude-opus', effort: 'max' }));
  });

  it('não aparece para quem não pode pedir revisões', () => {
    auth.role = 'SUPPORT';
    wrap(<StartReviewButton target={FINANCIAL} catalog={CATALOG} onStarted={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Revisar' })).toBeNull();
    cleanup();
    auth.role = 'SUPER_ADMIN';
    auth.areas = ['PLATFORM'];
    wrap(<StartReviewButton target={FINANCIAL} catalog={CATALOG} onStarted={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Revisar' })).toBeNull();
  });
});

describe('pré-requisitos da revisão', () => {
  it('lista o que falta, com o caminho para resolver', () => {
    wrap(<ReviewBlockers catalog={{ ...CATALOG, blockers: ['Configure a chave da Anthropic.', 'Suba o executor de revisões.'] }} />);
    expect(screen.getByText('Revisão por IA indisponível')).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Configure a chave da Anthropic.', 'Suba o executor de revisões.']);
    expect(screen.getByRole('link', { name: 'Integrações › Anthropic' }).getAttribute('href')).toBe('/superadmin/integrations/anthropic');
    expect(screen.getByRole('link', { name: 'Integrações › OpenAI' }).getAttribute('href')).toBe('/superadmin/integrations/openai');
  });

  it('não aparece sem pendências nem enquanto o catálogo carrega', () => {
    wrap(<ReviewBlockers catalog={CATALOG} />);
    expect(screen.queryByText('Revisão por IA indisponível')).toBeNull();
    cleanup();
    wrap(<ReviewBlockers catalog={undefined} />);
    expect(screen.queryByText('Revisão por IA indisponível')).toBeNull();
  });
});

describe('histórico de revisões', () => {
  const row = (id: string, extra: Partial<ReviewRow> = {}): ReviewRow => ({
    id, targetKey: 'module.financial', targetName: 'Financeiro', kind: 'module', status: 'INTEGRO', summary: 'Sem achados pendentes.', requestedBy: { id: 'admin', name: 'Administrador' },
    model: 'claude-opus', effort: 'high', mode: 'api', queuedAt: '2026-11-09T09:00:00Z', startedAt: '2026-11-09T09:01:00Z', finishedAt: '2026-11-09T09:30:00Z', usage: null, ...extra,
  });

  it('mostra o histórico vazio com a orientação de onde começar', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: [], page: 1, pageSize: 30, total: 0 });
    wrap(<HistoryTab catalog={CATALOG} onOpen={vi.fn()} />);
    expect(await screen.findByText('Nenhuma revisão feita ainda')).toBeTruthy();
    expect(screen.getByText('Escolha um alvo na aba Alvos e use Revisar.')).toBeTruthy();
  });

  it('abre o relatório pela linha, com o clique ou o teclado', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: [row('r1'), row('r2', { status: 'NAO_INTEGRO', summary: 'Dois achados pendentes.' })], page: 1, pageSize: 30, total: 2 });
    const onOpen = vi.fn();
    wrap(<HistoryTab catalog={CATALOG} onOpen={onOpen} />);
    expect(get).toHaveBeenCalledWith('/superadmin/reviews', { page: '1', pageSize: '30' }, expect.anything());
    const rows = await screen.findAllByRole('row', { name: 'Abrir revisão de Financeiro' });
    expect(within(rows[1]).getByText('Não íntegro')).toBeTruthy();
    fireEvent.click(within(rows[0]).getByText('Sem achados pendentes.'));
    expect(onOpen).toHaveBeenLastCalledWith('r1');
    fireEvent.keyDown(rows[1], { key: 'Enter' });
    expect(onOpen).toHaveBeenLastCalledWith('r2');
  });
});
