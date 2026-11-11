import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, Link, MemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { PageTabs, useUrlTab } from './PageTabs';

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
      <PageTabs label="Contas e usuários" value={tab} onChange={setTab} tabs={[
        { key: 'offices', label: 'Escritórios', count: 1234 },
        { key: 'users', label: 'Usuários', tone: 'warning', toneLabel: '3 usuários bloqueados' },
      ]} />
      <p>Aba aberta: {tab}</p>
      <Link to="/superadmin/accounts/users/u1">Abrir usuário</Link>
      <Location />
    </>
  );
}

const tabs = () => within(screen.getByRole('navigation', { name: 'Contas e usuários' }));
const tab = (name: RegExp) => tabs().getByRole('button', { name });
const address = () => new URLSearchParams(screen.getByLabelText('Endereço').textContent ?? '');

describe('abas das páginas do painel', () => {
  it('reflete a aba no endereço, sem guardar a padrão, e descarta a página e os filtros da aba anterior', () => {
    render(<MemoryRouter initialEntries={['/superadmin/accounts?q=silva&status=TRIAL&page=3&sort=name:asc']}><Accounts /></MemoryRouter>);
    expect(tab(/^Escritórios/).getAttribute('aria-current')).toBe('page');
    expect(tab(/^Usuários/).getAttribute('aria-current')).toBeNull();
    fireEvent.click(tab(/^Usuários/));
    expect(screen.getByText('Aba aberta: users')).toBeTruthy();
    expect(tab(/^Usuários/).getAttribute('aria-current')).toBe('page');
    expect(address().get('tab')).toBe('users');
    for (const key of ['q', 'status', 'page']) expect(address().get(key), key).toBeNull();
    // O que não é filtro da aba (ex.: a ordenação escolhida) continua.
    expect(address().get('sort')).toBe('name:asc');
    fireEvent.click(tab(/^Escritórios/));
    expect(screen.getByText('Aba aberta: offices')).toBeTruthy();
    expect(address().get('tab')).toBeNull();
  });

  it('abre a aba de um link direto e ignora aba desconhecida', () => {
    render(<MemoryRouter initialEntries={['/superadmin/accounts?tab=users']}><Accounts /></MemoryRouter>);
    expect(tab(/^Usuários/).getAttribute('aria-current')).toBe('page');
    cleanup();
    render(<MemoryRouter initialEntries={['/superadmin/accounts?tab=desconhecida']}><Accounts /></MemoryRouter>);
    expect(screen.getByText('Aba aberta: offices')).toBeTruthy();
    expect(tab(/^Escritórios/).getAttribute('aria-current')).toBe('page');
  });

  it('volta para a aba em que estava ao retornar de um detalhe', async () => {
    const router = createMemoryRouter([
      { path: '/superadmin/accounts', element: <Accounts /> },
      { path: '/superadmin/accounts/users/:id', element: <p>Detalhe do usuário</p> },
    ], { initialEntries: ['/superadmin/accounts'] });
    render(<RouterProvider router={router} />);
    fireEvent.click(tab(/^Usuários/));
    fireEvent.click(screen.getByRole('link', { name: 'Abrir usuário' }));
    expect(await screen.findByText('Detalhe do usuário')).toBeTruthy();
    await act(async () => { await router.navigate(-1); });
    expect(screen.getByText('Aba aberta: users')).toBeTruthy();
    expect(tab(/^Usuários/).getAttribute('aria-current')).toBe('page');
    expect(router.state.location.search).toBe('?tab=users');
    // Trocar de aba substitui a entrada do histórico: voltar de novo não passa pela aba anterior.
    await act(async () => { await router.navigate(-1); });
    expect(router.state.location.search).toBe('?tab=users');
    expect(screen.getByText('Aba aberta: users')).toBeTruthy();
  });

  it('mostra contador e situação de cada aba, esconde as ocultas e usa link nas abas com rota própria', () => {
    render(<MemoryRouter><PageTabs<string> label="Integrações" value="courts" tabs={[
      { key: 'overview', label: 'Visão geral', to: '/superadmin/integrations' },
      { key: 'courts', label: 'Buscas judiciais', to: '/superadmin/integrations/courts', tone: 'danger', toneLabel: 'Tribunal com falha' },
      { key: 'legacy', label: 'Referência', hidden: true },
    ]} /></MemoryRouter>);
    const nav = within(screen.getByRole('navigation', { name: 'Integrações' }));
    expect(nav.queryByRole('button')).toBeNull();
    expect(nav.getByRole('link', { name: 'Visão geral' }).getAttribute('href')).toBe('/superadmin/integrations');
    const courts = nav.getByRole('link', { name: /^Buscas judiciais/ });
    expect(courts.getAttribute('aria-current')).toBe('page');
    expect(within(courts).getByRole('img', { name: 'Tribunal com falha' })).toBeTruthy();
    expect(nav.queryByText('Referência')).toBeNull();
    cleanup();
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    expect(within(tab(/^Escritórios/)).getByText('1.234')).toBeTruthy();
    expect(within(tab(/^Usuários/)).getByRole('img', { name: '3 usuários bloqueados' })).toBeTruthy();
  });
});
