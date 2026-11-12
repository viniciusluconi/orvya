import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ShellMenuTrigger, ShellProvider, ShellSidebar } from './ShellSidebar';

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });
it('contém teclado e rolagem na gaveta de tablet e devolve o foco ao fechar', () => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(900);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => true }));
  render(<MemoryRouter><ShellProvider headerHeight="56px">
    <ShellMenuTrigger controls="test-navigation" />
    <ShellSidebar id="test-navigation" label="Menu de teste"><a href="#last">Último destino</a></ShellSidebar>
    <button>Conteúdo atrás do menu</button>
  </ShellProvider></MemoryRouter>);
  const trigger = screen.getByRole('button', { name: 'Abrir menu' });
  act(() => trigger.focus());
  fireEvent.click(trigger);
  const last = screen.getByRole('link', { name: 'Último destino' });
  act(() => last.focus());
  fireEvent.keyDown(last, { key: 'Tab' });
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Orvya — Área de trabalho' }));
  expect(document.body.style.overflow).toBe('hidden');
  expect(screen.getByRole('dialog', { name: 'Menu de teste' }).getAttribute('aria-modal')).toBe('true');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  expect(document.body.style.overflow).not.toBe('hidden');
});

it('recolhe e expande no desktop e mantém o modo escolhido ao navegar', () => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({ matches: query === '(min-width: 1024px)', media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => true }));
  render(<MemoryRouter><ShellProvider headerHeight="56px">
    <ShellMenuTrigger controls="test-navigation" />
    <ShellSidebar id="test-navigation" label="Menu de teste"><Link to="/destino">Destino</Link></ShellSidebar>
  </ShellProvider></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Recolher menu' }));
  expect(screen.getByRole('button', { name: 'Expandir menu' }).getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('[data-slot="sidebar"]')?.getAttribute('data-collapsible')).toBe('icon');
  fireEvent.click(screen.getByRole('link', { name: 'Destino' }));
  expect(screen.getByRole('button', { name: 'Expandir menu' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Expandir menu' }));
  expect(screen.getByRole('button', { name: 'Recolher menu' }).getAttribute('aria-expanded')).toBe('true');
  expect(document.body.style.overflow).not.toBe('hidden');
});

it('compacta a sidebar temporariamente e restaura a preferência anterior ao sair', () => {
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({ matches: query === '(min-width: 1024px)', media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => true }));
  function Layout() {
    const [compact, setCompact] = useState(false);
    return <ShellProvider headerHeight="56px" compact={compact}>
      <ShellSidebar id="test-navigation" label="Menu de teste"><Link to="/destino">Destino</Link></ShellSidebar>
      <button onClick={() => setCompact(value => !value)}>Alternar CLI</button>
    </ShellProvider>;
  }
  render(<MemoryRouter><Layout /></MemoryRouter>);
  expect(screen.getByRole('button', { name: 'Recolher menu' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Alternar CLI' }));
  expect(document.querySelector('[data-slot="sidebar"]')?.getAttribute('data-collapsible')).toBe('icon');
  fireEvent.click(screen.getByRole('button', { name: 'Alternar CLI' }));
  expect(screen.getByRole('button', { name: 'Recolher menu' })).toBeTruthy();
});

it('no desktop, recolhe e expande pelo topo do próprio menu e lembra o menu recuado ao recarregar', () => {
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({ matches: query === '(min-width: 1024px)', media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => true }));
  const shell = () => <MemoryRouter><ShellProvider headerHeight="56px">
    <ShellMenuTrigger controls="test-navigation" />
    <ShellSidebar id="test-navigation" label="Menu de teste"><Link to="/destino">Destino</Link></ShellSidebar>
  </ShellProvider></MemoryRouter>;
  const { unmount } = render(shell());
  // O botão do cabeçalho é só da gaveta (tablet e celular): no desktop há um único controle, no topo do menu.
  expect(screen.queryByRole('button', { name: 'Abrir menu' })).toBeNull();
  const navigation = screen.getByRole('navigation', { name: 'Menu de teste' });
  fireEvent.click(screen.getByRole('button', { name: 'Recolher menu' }));
  const expand = screen.getByRole('button', { name: 'Expandir menu' });
  expect(navigation.contains(expand)).toBe(true);
  unmount();
  render(shell());
  expect(document.querySelector('[data-slot="sidebar"]')?.getAttribute('data-collapsible')).toBe('icon');
  fireEvent.click(screen.getByRole('button', { name: 'Expandir menu' }));
  cleanup();
  render(shell());
  expect(screen.getByRole('button', { name: 'Recolher menu' })).toBeTruthy();
});
