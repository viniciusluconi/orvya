import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import ReviewsPage from './ReviewsPage';
import type { GitHubConfig } from '../integrations/types';
import type { ReviewCatalog, ReviewTarget } from './reviewTypes';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'admin', platformRole: auth.role, platformAreas: ['OPERATIONS'], isPrimarySuperAdmin: false }, memberships: [] }),
}));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); auth.role = 'SUPER_ADMIN'; });

const last = (status: NonNullable<ReviewTarget['lastReview']>['status'], id = `r-${status}`) => ({ id, status, finishedAt: '2026-11-09T10:00:00Z', startedAt: '2026-11-09T09:00:00Z', availableAt: null });
const target = (key: string, name: string, kind: ReviewTarget['kind'], lastReview: ReviewTarget['lastReview'] = null): ReviewTarget => ({ key, kind, name, scope: `escopo de ${name}`, docPath: `docs/modulos/revisoes/${key}.md`, lastReview });
const CATALOG: ReviewCatalog = {
  targets: [
    target('design-system', 'Design system e componentes compartilhados', 'design', last('INTEGRO')),
    target('acesso', 'Acesso, sessões e escritórios', 'module', last('INTEGRO')),
    target('financeiro', 'Financeiro do escritório', 'module', last('NAO_INTEGRO')),
    target('contatos', 'Contatos', 'module'),
    target('integration.smtp', 'E-mail', 'integration', last('ERROR')),
    target('integration.google', 'Login com Google', 'integration'),
  ],
  blockers: [],
  running: null,
  settings: { mode: 'api', model: 'claude-opus-5-5', modelLabel: 'Claude Opus 5.5', effort: 'alto' },
};
const GITHUB: GitHubConfig = {
  enabled: true, configured: true, tokenMasked: '••••1234', tokenSource: 'db', lastTest: null,
  repository: { checkedAt: new Date().toISOString(), isRepo: true, branch: 'main', remoteUrl: 'https://github.com/orvya/orvya', head: 'abc1234 Ajusta o painel', pending: 3, files: ['a.tsx', 'b.tsx', 'c.php'], ahead: 0, behind: 0, problem: null, error: null },
  executor: { available: true, task: null },
};

function Location() { const location = useLocation(); return <output aria-label="Endereço">{location.pathname}{location.search}</output>; }

function renderPage(path = '/superadmin/reviews', catalog: ReviewCatalog = CATALOG) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/superadmin/reviews/catalog') return catalog as never;
    if (url === '/superadmin/integrations/github') return GITHUB as never;
    if (url === '/superadmin/reviews') return { data: [], page: 1, pageSize: 30, total: 0 } as never;
    if (url.startsWith('/superadmin/reviews/')) return { ...CATALOG.targets[2], id: url.split('/').pop(), targetKey: 'financeiro', targetName: 'Financeiro do escritório', status: 'RUNNING', summary: null, requestedBy: null, model: null, effort: null, mode: null, queuedAt: '2026-11-12T10:00:00Z', startedAt: null, finishedAt: null, usage: null, findings: [], changedFiles: [], checks: [], log: '', cancelRequested: false, heartbeatAt: null, availableAt: null } as never;
    throw new Error(`GET inesperado: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><FeedbackProvider><ReviewsPage /><Location /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

const names = (section: string) => within(screen.getByRole('region', { name: section })).getAllByRole('row').slice(1).map((row) => row.querySelector('p')?.textContent);

/** Os filtros da aba ficam num só botão: escolhe a opção no painel e aplica. */
async function filterBy(option: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: /^Filtrar/ }));
  const panel = await screen.findByRole('dialog', { name: 'Filtros dos alvos' });
  fireEvent.click(within(panel).getByRole('radio', { name: option }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Aplicar' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Filtros dos alvos' })).toBeNull());
}

describe('revisões por IA, área própria do menu', () => {
  it('divide os alvos por função e põe primeiro o que precisa de atenção', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Revisões por IA' })).toBeTruthy();
    await screen.findByRole('region', { name: 'Módulos' });
    expect(names('Design system')).toEqual(['Design system e componentes compartilhados']);
    expect(names('Módulos')).toEqual(['Financeiro do escritório', 'Contatos', 'Acesso, sessões e escritórios']);
    expect(names('Integrações')).toEqual(['E-mail', 'Login com Google']);
    expect(within(screen.getByRole('region', { name: 'Integrações' })).getByText('Nunca revisada')).toBeTruthy();
    // A IA é escolhida em cada revisão; as integrações de IA (OpenAI e Anthropic) ficam a um clique.
    expect(screen.getByText(/o modelo e a força são escolhidos em cada revisão\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Configurar IA' }).getAttribute('href')).toBe('/superadmin/integrations');
    // A aba Alvos avisa quantos alvos precisam de atenção (não íntegro ou erro).
    expect(within(screen.getByRole('tablist', { name: 'Revisões por IA' })).getByRole('img', { name: '2 alvo(s) precisam de atenção' })).toBeTruthy();
  });

  it('filtra pela situação e pelo tipo, com a contagem de cada opção, e guarda o filtro na URL', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'Módulos' });
    await filterBy(/^Precisam de atenção \(2\)/);
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/reviews?situation=attention');
    expect(names('Módulos')).toEqual(['Financeiro do escritório']);
    expect(names('Integrações')).toEqual(['E-mail']);
    expect(screen.queryByRole('region', { name: 'Design system' })).toBeNull();
    await filterBy(/^Sem revisão concluída \(2\)/);
    expect(names('Módulos')).toEqual(['Contatos']);
    expect(names('Integrações')).toEqual(['Login com Google']);
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(names('Módulos')).toHaveLength(3);
  });

  it('com uma revisão em andamento, mostra o aviso no topo, abre o relatório e explica por que não dá para revisar outra', async () => {
    renderPage('/superadmin/reviews', { ...CATALOG, running: { id: 'r9', key: 'financeiro', status: 'RUNNING' } });
    const banner = await screen.findByText('Revisão em andamento: Financeiro do escritório');
    const modules = within(await screen.findByRole('region', { name: 'Módulos' }));
    const [financial, contacts] = modules.getAllByRole('button', { name: 'Revisar' });
    expect((financial as HTMLButtonElement).disabled).toBe(true);
    act(() => financial.parentElement!.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe('Revisão em andamento');
    act(() => contacts.parentElement!.focus());
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe('Outra revisão em andamento'));
    expect(within(screen.getByRole('tablist', { name: 'Revisões por IA' })).getByRole('img', { name: 'Revisão em andamento' })).toBeTruthy();
    fireEvent.click(within(banner.closest('[role="note"]')!).getByRole('button', { name: 'Acompanhar' }));
    expect(await screen.findByRole('dialog', { name: 'Revisão · Financeiro do escritório' })).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/superadmin/reviews/r9', undefined, expect.anything());
  });

  it('com pré-requisito pendente, avisa uma vez acima das abas e desliga o Revisar', async () => {
    renderPage('/superadmin/reviews', { ...CATALOG, blockers: ['Configure a chave da Anthropic.'] });
    const banner = await screen.findByRole('note');
    expect(within(banner).getByText('Revisão por IA indisponível')).toBeTruthy();
    expect(banner.compareDocumentPosition(screen.getByRole('tablist', { name: 'Revisões por IA' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const modules = within(await screen.findByRole('region', { name: 'Módulos' }));
    expect(modules.getAllByRole('button', { name: 'Revisar' }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(screen.getAllByText('Revisão por IA indisponível')).toHaveLength(1);
  });

  it('abre o último relatório de um alvo pela própria linha', async () => {
    renderPage();
    const modules = within(await screen.findByRole('region', { name: 'Módulos' }));
    const row = modules.getByText('Financeiro do escritório').closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Relatório' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/superadmin/reviews/r-NAO_INTEGRO', undefined, expect.anything()));
    // Alvo nunca revisado não tem relatório.
    expect(within(modules.getByText('Contatos').closest('tr')!).queryByRole('button', { name: 'Relatório' })).toBeNull();
  });

  it('o repositório reúne as alterações deixadas pelas revisões, com commit e envio só para quem pode operar', async () => {
    renderPage('/superadmin/reviews?tab=repository');
    expect(await screen.findByRole('heading', { name: 'Alterações no código' })).toBeTruthy();
    expect(screen.getByText('3 alteração(ões) sem commit')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Criar commit' })).toBeTruthy();
    // A aba não mostra contador: quantos arquivos esperam o commit fica no texto da própria aba aberta.
    expect(within(screen.getByRole('tab', { name: /Repositório/ })).queryByText('3')).toBeNull();
    cleanup();
    auth.role = 'SUPPORT';
    renderPage('/superadmin/reviews?tab=repository');
    expect(await screen.findByText('3 alteração(ões) sem commit')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Criar commit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enviar ao GitHub' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Atualizar estado' })).toBeTruthy();
  });
});
