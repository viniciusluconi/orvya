import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import FeaturesPage from './FeaturesPage';
import type { CatalogFeature, FeatureCatalog } from './types';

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
function renderPage(path = '/superadmin/features') {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/superadmin/features') return CATALOG as never;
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

  it('na coluna Planos, leva a Planos › Funções e avisa o que não depende do plano', async () => {
    renderPage();
    await screen.findByText('Gestão financeira');
    const rowOf = (label: string) => screen.getAllByRole('row').find((row) => row.querySelector('p')?.textContent === label)!;
    expect(within(rowOf('Cálculos jurídicos')).getByRole('link', { name: /Incluída em 1 de 2/ }).getAttribute('href')).toBe('/superadmin/plans?tab=functions');
    expect(within(rowOf('Relatórios novos')).getByText('Não depende do plano')).toBeTruthy();
    expect(within(rowOf('Gestão financeira')).getByText('Nenhum plano define')).toBeTruthy();
  });

  it('é só o catálogo: sem abas, indicadores nem revisões por IA (que têm área própria no menu)', async () => {
    renderPage();
    await screen.findByText('Gestão financeira');
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Indicadores' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Revisão por IA' })).toBeNull();
    expect(api.get).not.toHaveBeenCalledWith('/superadmin/reviews/catalog', undefined, expect.anything());
  });
});
