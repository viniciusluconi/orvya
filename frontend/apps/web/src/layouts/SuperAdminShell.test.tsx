import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider, useToast } from '@orvya/ui';
import { PLATFORM_AREAS } from '@orvya/shared';
import { api } from '@/lib/api';
import { SuperAdminShell } from './SuperAdminShell';

// O Repositório só aparece com `features.gitPanel` (o servidor publica a chave só em desenvolvimento).
const auth = vi.hoisted(() => ({ areas: [] as string[], primary: false, memberships: [] as { tenantId: string }[], features: { gitPanel: true } as Record<string, boolean> }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'actor', name: 'Administrador', email: 'admin@example.test', hasPhoto: false, platformRole: 'SUPER_ADMIN', platformAreas: auth.areas, isPrimarySuperAdmin: auth.primary },
    tenant: null,
    memberships: auth.memberships,
    features: auth.features,
    appVersion: '2026.11.3',
  }),
  useSignOut: () => vi.fn(),
}));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  auth.areas = [];
  auth.primary = false;
  auth.memberships = [];
  auth.features = { gitPanel: true };
});

function Location() {
  const location = useLocation();
  return <output aria-label="Endereço">{location.pathname}{location.search}</output>;
}

function renderShell(path = '/superadmin') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><FeedbackProvider><SuperAdminShell /><Location /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

// O menu lateral é a região "Menu do Super Admin" (marca, busca, destinos e conta); o cabeçalho do celular fica fora dela.
const menu = () => within(screen.getByRole('complementary', { name: 'Menu do Super Admin' }));
const DESTINATIONS = ['Painel', 'Contas e usuários', 'Aquisição', 'E-mail', 'Planos', 'Cobranças', 'Integrações', 'Repositório', 'Atividades', 'Configurações'];
const REMOVED = ['Saúde do sistema', 'Servidores', 'Docker', 'Terminal de comandos', 'Banco de dados', 'Alertas', 'Suporte por IA', 'Revisões por IA'];

describe('menu do Super Admin', () => {
  it('mostra apenas as páginas da área liberada', () => {
    auth.areas = ['BILLING'];
    renderShell();
    const nav = menu();
    for (const name of ['Painel', 'Planos', 'Cobranças']) expect(nav.getByRole('link', { name }), name).toBeTruthy();
    for (const name of ['Contas e usuários', 'Aquisição', 'Funcionalidades', 'Integrações', 'Repositório', 'Equipe Superadmin', 'Atividades', 'Configurações', ...REMOVED]) expect(nav.queryByRole('link', { name }), name).toBeNull();
  });

  it('padrão mantém o menu completo mesmo com uma lista de áreas inconsistente', () => {
    auth.areas = ['CLIENTS'];
    auth.primary = true;
    renderShell();
    const nav = menu();
    // Os dez destinos e o logotipo; as páginas retiradas (servidores, terminal, banco, assistente) não voltam.
    expect(nav.getAllByRole('link')).toHaveLength(DESTINATIONS.length + 1);
    for (const name of DESTINATIONS) expect(nav.getByRole('link', { name }), name).toBeTruthy();
    for (const name of REMOVED) expect(nav.queryByRole('link', { name }), name).toBeNull();
    // O Painel fica sozinho no topo e os demais destinos, em três grupos com rótulo.
    for (const title of ['Clientes', 'Comercial', 'Plataforma']) expect(nav.getByText(title), title).toBeTruthy();
  });

  it('mostra o Atendimento só com a chave do servidor, com o contador das conversas que pedem a equipe', async () => {
    auth.areas = ['CLIENTS'];
    const get = vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
      if (path === '/superadmin/support/conversations/counts') return { waiting: 1, mine: 0, unread: 2, attention: 3 } as never;
      throw new Error(`consulta inesperada: ${path}`);
    });
    renderShell();
    expect(menu().queryByRole('link', { name: /Atendimento/ })).toBeNull();
    expect(get).not.toHaveBeenCalled();
    cleanup();

    auth.features = { support: true };
    renderShell();
    const link = menu().getByRole('link', { name: /^Atendimento/ });
    expect(link.getAttribute('href')).toBe('/superadmin/support');
    await waitFor(() => expect(within(link).getAllByText('3').length).toBeGreaterThan(0));
    expect(within(link).getAllByText('conversas pedem a equipe').length).toBeGreaterThan(0);
  });

  it('destaca o destino nas páginas de detalhe da área', () => {
    auth.areas = [...PLATFORM_AREAS];
    renderShell('/superadmin/accounts/offices/abc');
    expect(menu().getByRole('link', { name: 'Contas e usuários' }).getAttribute('aria-current')).toBe('page');
    expect(menu().getByRole('link', { name: 'Painel' }).getAttribute('aria-current')).toBeNull();
  });

  it('mostra a versão em uso e só oferece voltar ao app a quem participa de um escritório', async () => {
    auth.areas = ['PLATFORM'];
    renderShell();
    expect(menu().getByText('v2026.11.3')).toBeTruthy();
    // A conta fica no rodapé do menu, com o nome da pessoa visível e como nome acessível.
    const openAccount = () => {
      const account = menu().getByRole('button', { name: 'Administrador' });
      expect(account.textContent).toContain('Administrador');
      expect(account.getAttribute('aria-haspopup')).toBe('menu');
      fireEvent.keyDown(account, { key: 'Enter' });
    };
    openAccount();
    expect(await screen.findByRole('menuitem', { name: 'Meu perfil' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Voltar ao app' })).toBeNull();
    cleanup();
    auth.memberships = [{ tenantId: 't1' }];
    renderShell();
    openAccount();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Voltar ao app' }));
    expect(screen.getByLabelText('Endereço').textContent).toBe('/app/workspace');
  });
});

function Notify() {
  const toast = useToast();
  return <button type="button" onClick={() => toast.error('Identificador em uso')}>Avisar</button>;
}

describe('avisos', () => {
  it('ficam no canto inferior esquerdo com o painel aberto, sem cobrir o rodapé das gavetas à direita', async () => {
    auth.areas = [...PLATFORM_AREAS];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    const tree = (shell: boolean) => <QueryClientProvider client={client}><MemoryRouter initialEntries={['/superadmin']}><FeedbackProvider>{shell && <SuperAdminShell />}<Notify /></FeedbackProvider></MemoryRouter></QueryClientProvider>;
    const corner = () => {
      const toaster = document.querySelector('[data-sonner-toaster]');
      return `${toaster?.getAttribute('data-y-position')}-${toaster?.getAttribute('data-x-position')}`;
    };
    const view = render(tree(true));
    fireEvent.click(screen.getByRole('button', { name: 'Avisar' }));
    expect(await screen.findByText('Identificador em uso')).toBeTruthy();
    expect(corner()).toBe('bottom-left');
    // Fora do painel (o app dos escritórios), os avisos voltam ao canto padrão.
    view.rerender(tree(false));
    await waitFor(() => expect(corner()).toBe('bottom-right'));
  });
});

/** Abre a barra de comandos pelo campo do menu e digita o termo. Escolher um resultado fecha a barra. */
async function search(value: string) {
  fireEvent.click(menu().getByRole('button', { name: /^Buscar…/ }));
  fireEvent.change(await screen.findByRole('combobox', { name: 'Buscar ou ir para' }), { target: { value } });
}

describe('barra de comandos', () => {
  it('encontra Cupons para quem cuida da cobrança sem consultar a API e não mostra o assistente, que foi removido', async () => {
    auth.areas = ['BILLING'];
    const get = vi.spyOn(api, 'get').mockResolvedValue({ tenants: [], users: [], invoices: [] });
    renderShell();
    expect(screen.queryByRole('link', { name: 'Suporte por IA' })).toBeNull();
    await search('cupons');
    fireEvent.click(await screen.findByRole('option', { name: /Planos/ }, { timeout: 5000 }));
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/plans');
    // Sem acesso total, a pesquisa só lista páginas: nenhuma consulta de escritórios, usuários ou pendências.
    expect(get).not.toHaveBeenCalled();
  });

  it('não oferece páginas de outras áreas', async () => {
    auth.areas = ['PLATFORM'];
    vi.spyOn(api, 'get').mockResolvedValue({ tenants: [], users: [], invoices: [] });
    renderShell();
    expect(menu().queryByRole('link', { name: 'Cobranças' })).toBeNull();
    await search('faturas');
    expect(await screen.findByText('Nada encontrado.')).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Cobranças/ })).toBeNull();
  });

  it('com acesso total, traz escritórios, usuários e cobranças nos endereços novos', async () => {
    auth.areas = [...PLATFORM_AREAS];
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      tenants: [{ id: 't1', name: 'Silva Advocacia', slug: 'silva', status: 'ACTIVE' }],
      users: [{ id: 'u1', name: 'Ana Souza', email: 'ana@example.test' }],
      invoices: [{ id: 'i1', asaasPaymentId: null, tenantName: 'Costa Advogados', value: '99.90', status: 'PENDING' }],
    });
    renderShell();
    await search('silva');
    expect(await screen.findByRole('option', { name: /Silva Advocacia/ })).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/superadmin/search', { q: 'silva' }, expect.anything());
    fireEvent.click(screen.getByRole('option', { name: /Ana Souza/ }));
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/accounts/users/u1');
    await search('costa');
    fireEvent.click(await screen.findByRole('option', { name: /Costa Advogados/ }));
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/billing/invoices/i1');
    await search('silva');
    fireEvent.click(await screen.findByRole('option', { name: /Silva Advocacia/ }));
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/accounts/offices/t1');
  });
});
