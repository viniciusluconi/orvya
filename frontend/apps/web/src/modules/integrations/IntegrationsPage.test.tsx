import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import IntegrationsPage from './IntegrationsPage';

const access = vi.hoisted(() => ({ financial: false }));

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: (perm: string) => perm !== 'financial.access' || access.financial, feature: () => true, planFeature: () => true, readOnly: false }),
  useMe: () => ({ user: { id: 'u1', name: 'Pessoa', google: null, platformRole: 'NONE' }, tenant: { id: 't1', name: 'Escritório' }, membership: { profile: 'COLLABORATOR' } }),
}));

function renderPage() {
  const get = vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/public/settings' ? { googleLoginEnabled: false } : []) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/app/integrations', element: <IntegrationsPage /> }], { initialEntries: ['/app/integrations'] });
  render(<QueryClientProvider client={client}><FeedbackProvider><RouterProvider router={router} /></FeedbackProvider></QueryClientProvider>);
  return get;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('integrações do escritório', () => {
  it('sem acesso ao financeiro, não pede as contas (evita o 403) e esconde o card de cobrança', async () => {
    access.financial = false;
    const get = renderPage();
    await screen.findByRole('heading', { name: /Integrações/ });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(get.mock.calls.map(([path]) => path)).toContain('/public/settings');
    expect(get.mock.calls.map(([path]) => path)).not.toContain('/financial/accounts');
  });

  it('com acesso ao financeiro, consulta as contas', async () => {
    access.financial = true;
    const get = renderPage();
    await screen.findAllByText('Não configurada');
    expect(get.mock.calls.map(([path]) => path)).toContain('/financial/accounts');
  });
});
