import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { PLATFORM_AREAS, type PlatformArea } from '@orvya/shared';
import { api } from '@/lib/api';
import { SuperAdminShell } from '@/layouts/SuperAdminShell';
import AdminsPage from './AdminsPage';

const auth = vi.hoisted(() => ({ areas: ['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS'] as string[], primary: false }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'actor', name: 'Administrador', platformRole: 'SUPER_ADMIN', platformAreas: auth.areas, isPrimarySuperAdmin: auth.primary }, memberships: [] }),
  useSignOut: () => vi.fn(),
  useRefreshMe: () => vi.fn(),
}));


afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  auth.areas = [...PLATFORM_AREAS];
  auth.primary = false;
});

const admins = (areas: PlatformArea[] = [...PLATFORM_AREAS]) => [
  { id: 'root', name: 'Padrão do onboarding', email: 'root@example.test', platformRole: 'SUPER_ADMIN', isPrimary: true, platformAreas: [...PLATFORM_AREAS], isActive: true },
  { id: 'other', name: 'Outro administrador', email: 'other@example.test', platformRole: 'SUPER_ADMIN', isPrimary: false, platformAreas: areas, isActive: true },
];

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><AdminsPage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return client;
}

function renderShell(pending = 0) {
  vi.spyOn(api, 'get').mockResolvedValue({ pending });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><SuperAdminShell /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

describe('gestão de acesso dos superadministradores', () => {
  it('identifica o padrão e oferece edição somente nas outras contas', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(admins());
    const client = renderPage();
    const root = (await screen.findByText('root@example.test')).closest('tr')!;
    expect(within(root).getByText('Padrão · protegido')).toBeTruthy();
    expect(within(root).getByText('Acesso total')).toBeTruthy();
    expect(within(root).queryByRole('button', { name: 'Editar acesso' })).toBeNull();
    expect(within(root).queryByRole('button', { name: 'Remover' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Editar acesso' })).toHaveLength(1);
    client.clear();
  });

  it('salva uma mudança só de áreas e exige ao menos uma seleção', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(admins());
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({});
    const client = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Editar acesso' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByText('Personalizar capacidades'));
    for (const area of ['Cobrança', 'Plataforma', 'Operação']) fireEvent.click(within(dialog).getByRole('checkbox', { name: area }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Clientes' }));
    expect((within(dialog).getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Clientes' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/superadmin/admins/other', { role: 'SUPER_ADMIN', platformAreas: ['CLIENTS'] }));
    client.clear();
  });

  it('administrador limitado pode consultar a lista, mas não gerenciar acessos', async () => {
    auth.areas = ['CLIENTS'];
    vi.spyOn(api, 'get').mockResolvedValue(admins());
    const client = renderPage();
    await screen.findByText('other@example.test');
    expect(screen.queryByRole('button', { name: 'Adicionar acesso' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar acesso' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remover' })).toBeNull();
    client.clear();
  });
});

describe('menu do Super Admin', () => {
  it('mostra apenas as páginas da área liberada', () => {
    auth.areas = ['BILLING'];
    renderShell();
    const nav = within(screen.getByRole('navigation', { name: 'Menu do Super Admin' }));
    expect(nav.getByRole('link', { name: 'Planos' })).toBeTruthy();
    for (const name of ['Escritórios', 'Administradores', 'Integrações', 'Saúde do sistema', 'Terminal de comandos', 'Banco de dados']) expect(nav.queryByRole('link', { name })).toBeNull();
  });

  it('encontra Cupons para quem cuida da cobrança e não mostra o assistente, que foi removido', () => {
    auth.areas = ['BILLING'];
    renderShell(3);
    expect(screen.queryByRole('link', { name: 'Suporte por IA' })).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Encontrar opção no painel' }), { target: { value: 'cupons' } });
    expect(screen.getByRole('link', { name: 'Cupons' })).toBeTruthy();
    cleanup();
    auth.areas = ['PLATFORM'];
    renderShell(3);
    expect(screen.queryByRole('link', { name: 'Cobranças' })).toBeNull();
    // O assistente de IA (Otto) foi retirado do produto: sem item no menu e sem consulta de pendências.
    expect(screen.queryByRole('link', { name: 'Suporte por IA' })).toBeNull();
    expect(screen.queryByText('solicitações pendentes', { exact: false })).toBeNull();
  });

  it('padrão mantém o menu completo mesmo com uma lista de áreas inconsistente', () => {
    auth.areas = ['CLIENTS'];
    auth.primary = true;
    renderShell();
    const nav = within(screen.getByRole('navigation', { name: 'Menu do Super Admin' }));
    // Oito destinos e o logotipo (o Suporte por IA saiu com o assistente); a operação técnica começa recolhida.
    expect(nav.getAllByRole('link')).toHaveLength(9);
    expect(nav.queryByRole('link', { name: 'Banco de dados' })).toBeNull();
    const group = nav.getByRole('button', { name: 'Operação técnica' });
    expect(group.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(group);
    for (const name of ['Visão geral', 'Escritórios', 'Planos', 'Integrações', 'Saúde do sistema', 'Terminal de comandos', 'Banco de dados']) expect(nav.getByRole('link', { name })).toBeTruthy();
  });

  it('encontra Banco de dados por RDS e preserva o grupo quando os outros itens são filtrados', () => {
    renderShell();
    fireEvent.change(screen.getByRole('textbox', { name: 'Encontrar opção no painel' }), { target: { value: 'rds' } });
    const nav = within(screen.getByRole('navigation', { name: 'Menu do Super Admin' }));
    expect(nav.getByRole('link', { name: 'Banco de dados' })).toBeTruthy();
    expect(nav.getByText('Operação técnica')).toBeTruthy();
    expect(nav.queryByRole('link', { name: 'Escritórios' })).toBeNull();
  });
});
