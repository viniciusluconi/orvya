import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import CalculationsHome from './CalculationsHome';
import { savedPath } from './SavedCalculationsPage';
import { parseSalaries } from './rgps/BenefitsPage';

const features: Record<string, boolean> = {};

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, feature: () => true, planFeature: () => true, readOnly: false }),
  useMe: () => ({
    user: { id: 'u1', name: 'Pessoa', google: null, platformRole: 'NONE' },
    tenant: { id: 't1', name: 'Escritório' },
    membership: { profile: 'COORDINATOR' },
    features,
  }),
}));

function renderHome(
  path = '/app/calculos',
  status = { active: true, tables: true, message: null as string | null },
) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/rgps/status') return status as never;
    return { items: [], total: 0, offset: 0, limit: 30 } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/app/calculos', element: <CalculationsHome /> }], {
    initialEntries: [path],
  });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete features.rgpsCalculations;
});

describe('tela inicial de Cálculos', () => {
  it('mostra as calculadoras em cards com a chave liberada', async () => {
    features.rgpsCalculations = true;
    renderHome();
    const nav = await screen.findByRole('navigation', { name: 'Calculadoras' });
    const hrefs = Array.from(nav.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([
      '/app/calculos/novo',
      '/app/calculos/rgps/utilidades',
      '/app/calculos/rgps/beneficios',
      '/app/calculos/rgps/atrasados',
      '/app/calculos/meus',
    ]);
    for (const title of [
      'Atualização judicial',
      'Utilidades',
      'RGPS Benefícios',
      'RGPS Atrasados',
      'Meus cálculos',
    ]) {
      expect(screen.getByRole('link', { name: new RegExp(title) })).toBeTruthy();
    }
  });

  it('avisa quando a integração com a Fábrica não está ativa', async () => {
    features.rgpsCalculations = true;
    renderHome('/app/calculos', {
      active: false,
      tables: false,
      message: 'A integração com a Fábrica de Cálculos ainda não foi ligada pela plataforma.',
    });
    expect(
      await screen.findByText('A integração com a Fábrica de Cálculos ainda não foi ligada pela plataforma.'),
    ).toBeTruthy();
  });

  it('sem a integração ativa, os cards do RGPS ficam indisponíveis e os demais seguem clicáveis', async () => {
    features.rgpsCalculations = true;
    renderHome('/app/calculos', {
      active: false,
      tables: false,
      message: 'A integração com a Fábrica de Cálculos ainda não foi ligada pela plataforma.',
    });
    await screen.findByText('A integração com a Fábrica de Cálculos ainda não foi ligada pela plataforma.');
    // Os dois cards da Fábrica perdem o link e ganham o selo; o que roda no próprio Orvya segue como link, inclusive
    // as Utilidades (tempo, prescrição, simuladores e PDF).
    expect(screen.queryByRole('link', { name: /RGPS Benefícios/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /RGPS Atrasados/ })).toBeNull();
    expect(screen.getAllByText('Indisponível')).toHaveLength(2);
    expect(screen.getByRole('link', { name: /Utilidades/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Atualização judicial/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Meus cálculos/ })).toBeTruthy();
  });

  it('sem a chave, ou com filtros da lista na URL, segue a lista de atualização judicial', async () => {
    renderHome();
    expect(await screen.findByRole('heading', { name: 'Cálculos' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Calculadoras' })).toBeNull();
    cleanup();
    features.rgpsCalculations = true;
    renderHome('/app/calculos?matterId=m1');
    await screen.findByRole('heading', { name: 'Cálculos' });
    expect(screen.queryByRole('navigation', { name: 'Calculadoras' })).toBeNull();
  });
});

describe('Meus cálculos e salários', () => {
  it('abre cada cálculo na calculadora certa', () => {
    expect(savedPath({ id: 'c1', type: 'DEBT' })).toBe('/app/calculos/c1');
    expect(savedPath({ id: 'c2', type: 'BENEFICIOS' })).toBe('/app/calculos/rgps/beneficios/c2');
    expect(savedPath({ id: 'c3', type: 'VALOR_CAUSA' })).toBe('/app/calculos/rgps/atrasados/c3');
  });

  it('lê salários colados em MM/AAAA valor ou AAAA-MM;valor', () => {
    expect(parseSalaries('01/2020 2.500,00\n2020-02;2600.5\n\n03/2020 R$ 1.234,56')).toEqual({
      salaries: [
        { competencia: '2020-01', valor: 2500, origem: 'USUARIO' },
        { competencia: '2020-02', valor: 2600.5, origem: 'USUARIO' },
        { competencia: '2020-03', valor: 1234.56, origem: 'USUARIO' },
      ],
      errors: [],
    });
    expect(parseSalaries('13/2020 10,00').errors).toEqual(['Linha 1: competência ou valor inválido.']);
    expect(parseSalaries('janeiro 10').errors).toEqual(['Linha 1: use "MM/AAAA valor".']);
  });
});
