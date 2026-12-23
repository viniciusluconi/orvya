import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { PLATFORM_AREAS, type PlatformArea } from '@orvya/shared';
import { api } from '@/lib/api';
import TeamPage from './TeamPage';

const auth = vi.hoisted(() => ({
  id: 'actor',
  areas: ['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS'] as string[],
}));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: {
      id: auth.id,
      name: 'Administrador',
      platformRole: 'SUPER_ADMIN',
      platformAreas: auth.areas,
      isPrimarySuperAdmin: false,
    },
    memberships: [],
  }),
  useRefreshMe: () => vi.fn(),
}));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  auth.id = 'actor';
  auth.areas = [...PLATFORM_AREAS];
});

const admins = (areas: PlatformArea[] = [...PLATFORM_AREAS]) => [
  {
    id: 'root',
    name: 'Criado na instalação',
    email: 'root@example.test',
    platformRole: 'SUPER_ADMIN',
    isPrimary: true,
    platformAreas: [...PLATFORM_AREAS],
    isActive: true,
    lastLoginAt: null,
    grantedAt: null,
    grantedBy: null,
  },
  {
    id: 'other',
    name: 'Outro administrador',
    email: 'other@example.test',
    platformRole: 'SUPER_ADMIN',
    isPrimary: false,
    platformAreas: areas,
    isActive: true,
    lastLoginAt: null,
    grantedAt: '2026-11-01T12:00:00Z',
    grantedBy: { id: 'root', name: 'Criado na instalação' },
  },
];

const NO_LIBREDESK = { configured: false, roles: [], defaultRole: 'Agent', error: null };
const LIBREDESK = { configured: true, roles: ['Agent', 'Admin'], defaultRole: 'Agent', error: null };
const ld = (status: string, access: boolean, role: string | null = null, error: string | null = null) => ({
  access,
  role,
  status,
  agentId: access ? 12 : null,
  error,
  syncedAt: null,
});

function renderPage(rows: unknown[] = admins(), libredesk: unknown = NO_LIBREDESK) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/superadmin/admins') return rows as never;
    if (path === '/superadmin/libredesk') return libredesk as never;
    if (path === '/superadmin/audit-logs') return { data: [], page: 1, pageSize: 20, total: 4 } as never;
    throw new Error(`GET inesperado: ${path}`);
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/superadmin/team']}>
        <FeedbackProvider>
          <TeamPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openPermissions(name = 'Outro administrador') {
  fireEvent.click(await screen.findByRole('button', { name: 'Permissões' }));
  return screen.findByRole('dialog', { name: `Permissões · ${name}` });
}

describe('Equipe Superadmin', () => {
  it('identifica o padrão e oferece edição somente nas outras contas', async () => {
    renderPage();
    const root = (await screen.findByText('root@example.test')).closest('tr')!;
    expect(within(root).getByText('Padrão · protegido')).toBeTruthy();
    expect(within(root).getByText('Super Admin · acesso total')).toBeTruthy();
    expect(within(root).queryByRole('button', { name: 'Permissões' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Permissões' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Adicionar membro' })).toBeTruthy();
    // Sem indicadores: os acessos de atendimento ficam no filtro de Atividades.
    expect(screen.queryByRole('link', { name: /Acessos de atendimento em 30 dias/ })).toBeNull();
  });

  it('salva uma mudança só de áreas e exige ao menos uma seleção', async () => {
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({});
    renderPage();
    const dialog = await openPermissions();
    fireEvent.click(within(dialog).getByText('Personalizar capacidades'));
    for (const area of ['Cobrança', 'Plataforma', 'Operação'])
      fireEvent.click(within(dialog).getByRole('checkbox', { name: area }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Clientes' }));
    expect(
      (within(dialog).getByRole('button', { name: 'Salvar permissões' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Clientes' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar permissões' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/superadmin/admins/other', {
        role: 'SUPER_ADMIN',
        platformAreas: ['CLIENTS'],
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Permissões · Outro administrador' })).toBeNull(),
    );
  });

  it('revoga o acesso pela zona de perigo da gaveta só depois de confirmar', async () => {
    const del = vi.spyOn(api, 'del').mockResolvedValue(undefined);
    renderPage();
    const dialog = await openPermissions();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revogar acesso' }));
    const confirm = await screen.findByRole('dialog', { name: 'Revogar o acesso de Outro administrador?' });
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Revogar acesso' }));
    await waitFor(() => expect(del).toHaveBeenCalledExactlyOnceWith('/superadmin/admins/other'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Permissões · Outro administrador' })).toBeNull(),
    );
  });

  it('não deixa remover o próprio acesso e pede confirmação para reduzi-lo', async () => {
    auth.id = 'other';
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({});
    renderPage();
    const row = (await screen.findByText('other@example.test')).closest('tr')!;
    expect(within(row).getByText('Você')).toBeTruthy();
    const dialog = await openPermissions();
    expect(
      (within(dialog).getByRole('button', { name: 'Revogar acesso' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      within(dialog).getByText(
        'Você não pode remover o próprio acesso; peça a outra pessoa com acesso total.',
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByText('Personalizar capacidades'));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Operação' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar permissões' }));
    const confirm = await screen.findByRole('dialog', { name: 'Reduzir o seu próprio acesso?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Reduzir o seu próprio acesso?' })).toBeNull(),
    );
    expect(patch).not.toHaveBeenCalled();
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Permissões · Outro administrador' })).getByRole(
        'button',
        { name: 'Salvar permissões' },
      ),
    );
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Reduzir o seu próprio acesso?' })).getByRole(
        'button',
        { name: 'Reduzir meu acesso' },
      ),
    );
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/superadmin/admins/other', {
        role: 'SUPER_ADMIN',
        platformAreas: ['CLIENTS', 'BILLING', 'PLATFORM'],
      }),
    );
  });

  it('administrador limitado pode consultar a lista, mas não gerenciar acessos', async () => {
    auth.areas = ['CLIENTS'];
    renderPage();
    await screen.findByText('other@example.test');
    expect(screen.queryByRole('button', { name: 'Adicionar membro' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Permissões' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revogar acesso' })).toBeNull();
    // A página é só a equipe: sem indicadores, ela não consulta o histórico de atividades.
    expect(api.get).not.toHaveBeenCalledWith('/superadmin/audit-logs', expect.anything(), expect.anything());
    expect(screen.queryByRole('region', { name: 'Indicadores' })).toBeNull();
  });

  it('liga a CLI por pessoa, inclusive para o administrador padrão, e mostra quem a tem', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    const [root, other] = admins(['CLIENTS']);
    renderPage([root, { ...other, cliAccess: true, platformAreas: ['OPERATIONS'] }]);
    const rootRow = (await screen.findByText('root@example.test')).closest('tr')!;
    const otherRow = screen.getByText('other@example.test').closest('tr')!;
    expect(otherRow.textContent).toContain(' + CLI');
    expect(rootRow.textContent).not.toContain(' + CLI');
    fireEvent.click(within(rootRow).getByRole('button', { name: 'CLI' }));
    const dialog = await screen.findByRole('dialog', { name: 'CLI · Criado na instalação' });
    const save = within(dialog).getByRole('button', { name: 'Salvar' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Acesso à CLI' }));
    fireEvent.click(save);
    await waitFor(() =>
      expect(put).toHaveBeenCalledExactlyOnceWith('/superadmin/admins/root/cli', { access: true }),
    );
  });

  it('sem a integração do Libredesk, não mostra coluna nem botão', async () => {
    renderPage();
    await screen.findByText('root@example.test');
    expect(screen.queryByRole('columnheader', { name: 'Libredesk' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Libredesk' })).toBeNull();
  });

  it('mostra a situação no Libredesk e concede acesso ao administrador padrão com a função escolhida', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({});
    const [root, other] = admins();
    renderPage(
      [
        { ...root, libredesk: ld('OFF', false) },
        { ...other, libredesk: ld('ERROR', true, 'Admin', 'O Libredesk recusou a chave de API.') },
      ],
      LIBREDESK,
    );
    const otherRow = (await screen.findByText('other@example.test')).closest('tr')!;
    expect(within(otherRow).getByText('Erro')).toBeTruthy();
    expect(within(otherRow).getByText('Admin')).toBeTruthy();
    const rootRow = screen.getByText('root@example.test').closest('tr')!;
    expect(within(rootRow).getByText('Sem acesso')).toBeTruthy();
    // O padrão não tem Permissões, mas tem Libredesk.
    expect(within(rootRow).queryByRole('button', { name: 'Permissões' })).toBeNull();
    fireEvent.click(within(rootRow).getByRole('button', { name: 'Libredesk' }));
    const dialog = await screen.findByRole('dialog', { name: 'Libredesk · Criado na instalação' });
    const role = within(dialog).getByRole('combobox', { name: 'Função Libredesk' }) as HTMLSelectElement;
    expect(role.disabled).toBe(true);
    expect((within(dialog).getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Acesso ao Libredesk' }));
    fireEvent.change(role, { target: { value: 'Admin' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledExactlyOnceWith('/superadmin/admins/root/libredesk', {
        access: true,
        role: 'Admin',
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Libredesk · Criado na instalação' })).toBeNull(),
    );
  });

  it('a falha da última sincronização aparece no formulário do Libredesk', async () => {
    const [, other] = admins();
    renderPage(
      [{ ...other, libredesk: ld('ERROR', true, 'Admin', 'O Libredesk não respondeu.') }],
      LIBREDESK,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Libredesk' }));
    const dialog = await screen.findByRole('dialog', { name: 'Libredesk · Outro administrador' });
    expect(within(dialog).getByText('Última sincronização falhou: O Libredesk não respondeu.')).toBeTruthy();
  });
});

it('com o Libredesk recusando o Orvya, a Equipe avisa que os acessos e as senhas não estão chegando lá', async () => {
  renderPage(admins(), { ...LIBREDESK, roles: [], error: 'O Libredesk recusou a chave de API.' });
  expect(
    await screen.findByText(/Os acessos e as senhas da equipe não estão chegando ao Libredesk\./),
  ).toBeTruthy();
  expect(screen.getByText(/O Libredesk recusou a chave de API\./)).toBeTruthy();
});
