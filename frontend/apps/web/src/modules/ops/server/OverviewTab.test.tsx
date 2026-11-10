import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import { OverviewTab } from './OverviewTab';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderPage(metrics: unknown, alerts: unknown = []) {
  vi.spyOn(api, 'get').mockImplementation(async path => {
    if (path.endsWith('/metrics/current')) {
      if (metrics instanceof Error) throw metrics;
      return metrics as never;
    }
    if (path.endsWith('/alerts/firing')) {
      if (alerts instanceof Error) throw alerts;
      return alerts as never;
    }
    return fixtures.history as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><OverviewTab server={fixtures.server} /></MemoryRouter></QueryClientProvider>);
  return client;
}

it('distingue capacidade normal, atenção e nível crítico nas métricas atuais', async () => {
  const client = renderPage({ ...fixtures.metrics, at: new Date().toISOString(), cpuPct: 94 });
  await screen.findByText('Online');
  expect(screen.getByRole('group', { name: 'CPU' }).getAttribute('data-tone')).toBe('bad');
  expect(screen.getByRole('group', { name: 'Memória' }).getAttribute('data-tone')).toBe('warn');
  expect(screen.getByRole('group', { name: 'Carga do sistema' }).getAttribute('data-tone')).toBe('ok');
  expect(within(screen.getByRole('group', { name: 'CPU' })).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('94');
  client.clear();
});

it('identifica métricas antigas e evita mostrar indicadores verdes para dados desatualizados', async () => {
  const client = renderPage({ ...fixtures.metrics, at: new Date(Date.now() - 600_000).toISOString() });
  await screen.findByText('Métricas desatualizadas');
  expect(screen.getByText('Coleta atrasada')).toBeTruthy();
  expect(screen.getByRole('group', { name: 'CPU' }).getAttribute('data-tone')).toBe('neutral');
  expect(screen.queryByRole('progressbar', { name: 'CPU — utilização' })).toBeNull();
  client.clear();
});

it('não apresenta agente online ou zero alertas quando as consultas falham', async () => {
  const client = renderPage(new ApiError(503, 'AGENT_UNREACHABLE', 'Agente sem resposta'), new Error('Falha na consulta de alertas'));
  await screen.findByText('Offline');
  expect(screen.queryByText('Online')).toBeNull();
  const alerts = screen.getByRole('group', { name: 'Alertas da plataforma' });
  expect(within(alerts).getByText('—')).toBeTruthy();
  expect(alerts.getAttribute('data-tone')).toBe('neutral');
  await screen.findByText('Falha ao consultar alertas');
  client.clear();
});
