import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, Link, MemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { LinkProvider, Tabs } from '@orvya/ui';
import { useUrlTab } from './useUrlTab';

/*
 * Abas das páginas do painel: as `Tabs` de @orvya/ui (as mesmas do aplicativo) com a aba refletida em `?tab=` por
 * `useUrlTab`. Substitui os testes do antigo PageTabs do kit, com as mesmas garantias.
 */

afterEach(cleanup);

const TABS = ['offices', 'users'] as const;

function Location() {
  const location = useLocation();
  return <output aria-label="Endereço">{location.search}</output>;
}

function Accounts() {
  const [tab, setTab] = useUrlTab(TABS, 'offices', ['q', 'status']);
  return (
    <>
      <Tabs
        ariaLabel="Contas e usuários"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'offices', label: 'Escritórios', count: 1234 },
          { key: 'users', label: 'Usuários', status: { tone: 'warning', label: '3 usuários bloqueados' } },
        ]}
      />
      <p>Aba aberta: {tab}</p>
      <Link to="/superadmin/accounts/users/u1">Abrir usuário</Link>
      <Location />
    </>
  );
}

const tabs = () => within(screen.getByRole('tablist', { name: 'Contas e usuários' }));
const tab = (name: RegExp) => tabs().getByRole('tab', { name });
const address = () => new URLSearchParams(screen.getByLabelText('Endereço').textContent ?? '');

describe('abas das páginas do painel', () => {
  it('reflete a aba no endereço, sem guardar a padrão, e descarta a página e os filtros da aba anterior', () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/accounts?q=silva&status=TRIAL&page=3&sort=name:asc']}>
        <Accounts />
      </MemoryRouter>,
    );
    expect(tab(/^Escritórios/).getAttribute('aria-selected')).toBe('true');
    expect(tab(/^Usuários/).getAttribute('aria-selected')).toBe('false');
    fireEvent.click(tab(/^Usuários/));
    expect(screen.getByText('Aba aberta: users')).toBeTruthy();
    expect(tab(/^Usuários/).getAttribute('aria-selected')).toBe('true');
    expect(address().get('tab')).toBe('users');
    for (const key of ['q', 'status', 'page']) expect(address().get(key), key).toBeNull();
    // O que não é filtro da aba (ex.: a ordenação escolhida) continua.
    expect(address().get('sort')).toBe('name:asc');
    fireEvent.click(tab(/^Escritórios/));
    expect(screen.getByText('Aba aberta: offices')).toBeTruthy();
    expect(address().get('tab')).toBeNull();
  });

  it('abre a aba de um link direto e ignora aba desconhecida', () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/accounts?tab=users']}>
        <Accounts />
      </MemoryRouter>,
    );
    expect(tab(/^Usuários/).getAttribute('aria-selected')).toBe('true');
    cleanup();
    render(
      <MemoryRouter initialEntries={['/superadmin/accounts?tab=desconhecida']}>
        <Accounts />
      </MemoryRouter>,
    );
    expect(screen.getByText('Aba aberta: offices')).toBeTruthy();
    expect(tab(/^Escritórios/).getAttribute('aria-selected')).toBe('true');
  });

  it('volta para a aba em que estava ao retornar de um detalhe', async () => {
    const router = createMemoryRouter(
      [
        { path: '/superadmin/accounts', element: <Accounts /> },
        { path: '/superadmin/accounts/users/:id', element: <p>Detalhe do usuário</p> },
      ],
      { initialEntries: ['/superadmin/accounts'] },
    );
    render(<RouterProvider router={router} />);
    fireEvent.click(tab(/^Usuários/));
    fireEvent.click(screen.getByRole('link', { name: 'Abrir usuário' }));
    expect(await screen.findByText('Detalhe do usuário')).toBeTruthy();
    await act(async () => {
      await router.navigate(-1);
    });
    expect(screen.getByText('Aba aberta: users')).toBeTruthy();
    expect(tab(/^Usuários/).getAttribute('aria-selected')).toBe('true');
    expect(router.state.location.search).toBe('?tab=users');
    // Trocar de aba substitui a entrada do histórico: voltar de novo não passa pela aba anterior.
    await act(async () => {
      await router.navigate(-1);
    });
    expect(router.state.location.search).toBe('?tab=users');
    expect(screen.getByText('Aba aberta: users')).toBeTruthy();
  });

  it('mostra o contador e a situação de cada aba, esconde as ocultas e usa link nas abas com rota própria', () => {
    render(
      <MemoryRouter>
        <LinkProvider component={Link}>
          <Tabs<string>
            ariaLabel="Integrações"
            value="courts"
            items={[
              { key: 'overview', label: 'Visão geral', to: '/superadmin/integrations' },
              {
                key: 'courts',
                label: 'Buscas judiciais',
                to: '/superadmin/integrations/courts',
                status: { tone: 'danger', label: 'Tribunal com falha' },
              },
              { key: 'legacy', label: 'Referência', hidden: true },
            ]}
          />
        </LinkProvider>
      </MemoryRouter>,
    );
    const nav = within(screen.getByRole('navigation', { name: 'Integrações' }));
    expect(nav.queryByRole('button')).toBeNull();
    expect(nav.getByRole('link', { name: 'Visão geral' }).getAttribute('href')).toBe(
      '/superadmin/integrations',
    );
    const courts = nav.getByRole('link', { name: /^Buscas judiciais/ });
    expect(courts.getAttribute('aria-current')).toBe('page');
    expect(within(courts).getByRole('img', { name: 'Tribunal com falha' })).toBeTruthy();
    expect(nav.queryByText('Referência')).toBeNull();
    cleanup();
    render(
      <MemoryRouter>
        <Accounts />
      </MemoryRouter>,
    );
    expect(within(tab(/^Escritórios/)).getByText('1.234')).toBeTruthy();
    expect(within(tab(/^Usuários/)).getByRole('img', { name: '3 usuários bloqueados' })).toBeTruthy();
  });
});
