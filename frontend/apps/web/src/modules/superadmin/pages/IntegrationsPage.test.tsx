import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import IntegrationsPage from './IntegrationsPage';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { platformRole: auth.role, email: 'admin@example.test', platformAreas: ['PLATFORM', 'BILLING', 'OPERATIONS', 'CLIENTS'] } }) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); auth.role = 'SUPER_ADMIN'; });

function Location() { const location = useLocation(); return <output aria-label="Endereço">{location.search}</output>; }
function renderPage(entry = '/superadmin/integrations') {
  vi.spyOn(api, 'get').mockResolvedValue(fixtures.integrations);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><FeedbackProvider><IntegrationsPage /><Location /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return client;
}

it('abre a integração indicada na URL e mantém os outros parâmetros ao trocar de aba', async () => {
  const client = renderPage('/superadmin/integrations?tab=storage&scope=platform');
  await screen.findByRole('heading', { name: 'Armazenamento de arquivos' });
  expect(screen.queryByRole('heading', { name: 'Asaas (plataforma)' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Login com Google' }));
  expect(screen.getByRole('tab', { name: 'Login com Google' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByLabelText('Endereço').textContent).toContain('tab=google');
  expect(screen.getByLabelText('Endereço').textContent).toContain('scope=platform');
  expect(screen.queryByRole('heading', { name: 'Armazenamento de arquivos' })).toBeNull();
  expect(screen.getByText('Não configurado', { selector: '[data-slot="badge"]' }).getAttribute('data-tone')).toBe('danger');
  client.clear();
});

it('mostra o resultado do teste na integração correta e o preserva ao alternar as abas', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
  const client = renderPage('/superadmin/integrations?tab=storage');
  fireEvent.click(await screen.findByRole('button', { name: 'Testar' }));
  await screen.findByText('Conexão verificada');
  expect(post).toHaveBeenCalledWith('/superadmin/integrations/storage/test', undefined);
  // O desfecho substitui o aviso "processando" do mesmo teste.
  await waitFor(() => expect(document.querySelector('[data-sonner-toast][data-type="success"]')?.textContent).toContain('Teste concluído com sucesso.'));
  expect(document.querySelector('[data-sonner-toast][data-type="loading"]')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'E-mail' }));
  await screen.findByRole('heading', { name: 'E-mail (SMTP)' });
  expect(screen.queryByText('Conexão verificada')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Armazenamento' }));
  expect(screen.getByText('Conexão verificada').getAttribute('data-tone')).toBe('success');
  client.clear();
});

it('mantém os comandos de alteração ocultos para suporte', async () => {
  auth.role = 'SUPPORT';
  const client = renderPage('/superadmin/integrations?tab=storage');
  await screen.findByRole('heading', { name: 'Armazenamento de arquivos' });
  expect(screen.queryByRole('button', { name: 'Alterar Amazon S3' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Voltar ao MinIO' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copiar arquivos do MinIO' })).toBeNull();
  client.clear();
});
