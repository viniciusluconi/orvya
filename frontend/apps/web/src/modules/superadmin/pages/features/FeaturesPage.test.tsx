import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import FeaturesPage from './FeaturesPage';
import type { CatalogFeature, FeatureCatalog } from './types';
import type { ReviewCatalog } from './reviewTypes';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'admin', platformRole: 'SUPER_ADMIN', platformAreas: ['OPERATIONS'], isPrimarySuperAdmin: false }, memberships: [] }),
}));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

const feature = (key: string, label: string, extra: Partial<CatalogFeature> = {}): CatalogFeature => ({
  key, label, description: `${label} nos escritórios.`, rule: 'Padrão global, com exceções por escritório.', control: 'flag', enforcement: 'server', enabledGlobal: true,
  plans: [], overrides: [], updatedAt: null, reviewKey: null, ...extra,
});
const CATALOG: FeatureCatalog = {
  items: [
    feature('financial', 'Gestão financeira', { overrides: [{ tenantId: 't1', tenantName: 'Silva Advocacia', enabled: false }], reviewKey: 'module.financial' }),
    feature('documents', 'Modelos de documentos', { enabledGlobal: false }),
    feature('reports.new', 'Relatórios novos', { enabledGlobal: false, overrides: [{ tenantId: 't2', tenantName: 'Costa Advogados', enabled: true }] }),
    feature('calculations', 'Cálculos jurídicos', { control: 'plan', enabledGlobal: null, plans: [{ code: 'SMART', name: 'Smart', included: true }] }),
  ],
  unknown: [],
  plansTotal: 2,
};
const REVIEWS: ReviewCatalog = {
  targets: [
    { key: 'module.financial', kind: 'module', name: 'Financeiro', scope: 'app/Modules/Financial', docPath: 'docs/integridade/financeiro.md', lastReview: null },
    { key: 'integration.smtp', kind: 'integration', name: 'E-mail', scope: 'app/Core/Services/MailService.php', docPath: 'docs/integridade/email.md', lastReview: null },
  ],
  blockers: [],
  running: { id: 'r1', key: 'module.financial', status: 'RUNNING' },
  settings: { mode: 'api', model: 'claude-opus', modelLabel: 'Claude Opus', effort: 'high' },
};

function renderPage(path = '/superadmin/features', reviews: ReviewCatalog = REVIEWS) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/superadmin/features') return CATALOG as never;
    if (url === '/superadmin/reviews/catalog') return reviews as never;
    if (url === '/superadmin/reviews') return { data: [], page: 1, pageSize: 30, total: 0 } as never;
    throw new Error(`GET inesperado: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><FeedbackProvider><FeaturesPage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

const listed = () => within(screen.getByRole('region', { name: 'Catálogo de funcionalidades' })).getAllByRole('row').slice(1).map((row) => row.querySelector('p')?.textContent);

/** Os filtros da página ficam num só botão: escolhe a situação no painel e aplica. */
async function filterBy(option: string) {
  fireEvent.click(screen.getByRole('button', { name: /^Filtrar/ }));
  const panel = await screen.findByRole('dialog', { name: 'Filtros do catálogo' });
  fireEvent.click(within(panel).getByRole('radio', { name: option }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Aplicar' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Filtros do catálogo' })).toBeNull());
}

describe('catálogo de funcionalidades', () => {
  it('filtra pela situação no padrão global e pelas exceções de escritório', async () => {
    renderPage();
    await screen.findByText('Gestão financeira');
    expect(listed()).toEqual(['Gestão financeira', 'Modelos de documentos', 'Relatórios novos', 'Cálculos jurídicos']);
    await filterBy('Com exceções');
    expect(listed()).toEqual(['Gestão financeira', 'Relatórios novos']);
    // O botão mostra quantos filtros estão aplicados.
    expect(screen.getByRole('button', { name: 'Filtrar (1)' })).toBeTruthy();
    await filterBy('Desligadas no padrão');
    expect(listed()).toEqual(['Modelos de documentos', 'Relatórios novos']);
    await filterBy('Ligadas no padrão');
    expect(listed()).toEqual(['Gestão financeira', 'Cálculos jurídicos']);
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(listed()).toHaveLength(4);
  });
});

describe('revisões por IA dos módulos', () => {
  it('mostra o "Revisar" desligado com o motivo enquanto uma revisão está em andamento', async () => {
    renderPage('/superadmin/features?tab=reviews');
    const targets = within(await screen.findByRole('region', { name: 'Módulos e integrações' }));
    await targets.findByText('Financeiro');
    const [financial, smtp] = targets.getAllByRole('button', { name: 'Revisar' });
    expect((financial as HTMLButtonElement).disabled).toBe(true);
    expect((smtp as HTMLButtonElement).disabled).toBe(true);
    act(() => financial.parentElement!.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe('Revisão em andamento');
    act(() => smtp.parentElement!.focus());
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe('Outra revisão em andamento'));
    // A aba sinaliza a revisão em andamento.
    expect(within(screen.getByRole('tablist', { name: 'Funcionalidades' })).getByRole('img', { name: 'Revisão em andamento' })).toBeTruthy();
  });

  it('com pré-requisito pendente, avisa acima dos alvos e desliga o "Revisar" apontando para o aviso', async () => {
    renderPage('/superadmin/features?tab=reviews', { ...REVIEWS, running: null, blockers: ['Configure a chave da Anthropic.'] });
    const banner = await screen.findByRole('note');
    expect(within(banner).getByText('Revisão por IA indisponível')).toBeTruthy();
    expect(within(banner).getByText('Configure a chave da Anthropic.')).toBeTruthy();
    const targets = screen.getByRole('region', { name: 'Módulos e integrações' });
    expect(banner.compareDocumentPosition(targets) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await within(targets).findByText('Financeiro');
    const buttons = within(targets).getAllByRole('button', { name: 'Revisar' });
    expect(buttons.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    act(() => buttons[0].parentElement!.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe('Indisponível: há pré-requisito pendente (veja o aviso acima).');
    // O aviso aparece uma vez só, no topo da aba.
    expect(screen.getAllByText('Revisão por IA indisponível')).toHaveLength(1);
  });
});
