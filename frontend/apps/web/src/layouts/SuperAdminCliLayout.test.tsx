import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Link, MemoryRouter } from 'react-router-dom';
import { SuperAdminCliLayoutProvider, useSuperAdminCliLayout } from './SuperAdminCliLayout';

const KEY = 'orvya.superadmin.cli.expanded';
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.removeItem(KEY); });
function Controls() {
  const { fullscreen, setExpanded } = useSuperAdminCliLayout();
  return <>
    <button onClick={() => setExpanded(current => !current)}>{fullscreen ? 'Restaurar' : 'Expandir'}</button>
    <output aria-label="Modo atual">{fullscreen ? 'inteira' : 'painel'}</output>
    <Link to="/superadmin">Visão geral</Link><Link to="/superadmin/ops/cli">Terminal</Link>
  </>;
}
const app = () => <MemoryRouter initialEntries={['/superadmin/ops/cli']}><SuperAdminCliLayoutProvider><Controls /></SuperAdminCliLayoutProvider></MemoryRouter>;
it('persiste o modo ao recarregar e o aplica apenas na rota da CLI', () => {
  const view = render(app());
  fireEvent.click(screen.getByRole('button', { name: 'Expandir' }));
  expect(localStorage.getItem(KEY)).toBe('true');
  fireEvent.click(screen.getByRole('link', { name: 'Visão geral' }));
  expect(screen.getByLabelText('Modo atual').textContent).toBe('painel');
  fireEvent.click(screen.getByRole('link', { name: 'Terminal' }));
  expect(screen.getByLabelText('Modo atual').textContent).toBe('inteira');
  view.unmount();
  render(app());
  expect(screen.getByRole('button', { name: 'Restaurar' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }));
  expect(localStorage.getItem(KEY)).toBe('false');
});
it('alterna mesmo com armazenamento indisponível', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Bloqueado'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Bloqueado'); });
  render(app());
  fireEvent.click(screen.getByRole('button', { name: 'Expandir' }));
  expect(screen.getByRole('button', { name: 'Restaurar' })).toBeTruthy();
});
