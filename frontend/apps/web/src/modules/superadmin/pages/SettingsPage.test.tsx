import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, Link, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { NavigationCoordinator } from '@/app/NavigationCoordinator';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import SettingsPage from './SettingsPage';

vi.mock('@/lib/auth', () => ({ useMe: () => fixtures.me }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderPage(entry = '/superadmin/settings') {
  vi.spyOn(api, 'get').mockImplementation(async path => (path === '/superadmin/settings' ? fixtures.settings : fixtures.plans) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ element: <NavigationCoordinator />, children: [
    { path: '/superadmin/settings', element: <><SettingsPage /><Link to="/other">Outra página</Link></> },
    { path: '/other', element: <p>Outra página aberta</p> },
  ] }], { initialEntries: [entry] });
  render(<QueryClientProvider client={client}><FeedbackProvider><RouterProvider router={router} /></FeedbackProvider></QueryClientProvider>);
  return { client, router };
}

it('preserva alterações ao trocar de aba e ainda confirma a saída da página', async () => {
  const { client } = renderPage();
  fireEvent.change(await screen.findByRole('textbox', { name: 'E-mail para alertas de integração' }), { target: { value: 'rascunho@example.test' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Suporte' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'E-mail para alertas de integração' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Geral e cadastro' }));
  expect(screen.getByRole('textbox', { name: 'E-mail para alertas de integração' })).toHaveProperty('value', 'rascunho@example.test');
  fireEvent.click(screen.getByRole('link', { name: 'Outra página' }));
  await screen.findByRole('dialog', { name: 'Descartar alterações?' });
  expect(screen.queryByText('Outra página aberta')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Continuar editando' }));
  client.clear();
});

it('mantém os links antigos das seções e abre sua aba correspondente', async () => {
  const { client } = renderPage('/superadmin/settings#setting-retention');
  await screen.findByRole('textbox', { name: 'Histórico de alterações (dias, 180–3650)' });
  expect(screen.getByRole('tab', { name: 'Segurança e retenção' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('textbox', { name: 'E-mail para alertas de integração' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: /Purge de escritório/ })).toBeNull();
  client.clear();
});
