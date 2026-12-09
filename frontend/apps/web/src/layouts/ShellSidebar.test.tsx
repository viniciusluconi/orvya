import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { ShellMenuTrigger, ShellProvider, ShellSidebar } from './ShellSidebar';
import { ShellProfileButton, ShellVersion } from './ShellUser';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});
it('contém teclado e rolagem na gaveta de tablet e devolve o foco ao fechar', () => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(900);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => true,
  }));
  render(
    <MemoryRouter>
      <ShellProvider headerHeight="56px">
        <ShellMenuTrigger controls="test-navigation" />
        <ShellSidebar id="test-navigation" label="Menu de teste">
          <a href="#last">Último destino</a>
        </ShellSidebar>
        <button>Conteúdo atrás do menu</button>
      </ShellProvider>
    </MemoryRouter>,
  );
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
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: query === '(min-width: 1024px)',
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => true,
  }));
  render(
    <MemoryRouter>
      <ShellProvider headerHeight="56px">
        <ShellMenuTrigger controls="test-navigation" />
        <ShellSidebar id="test-navigation" label="Menu de teste">
          <Link to="/destino">Destino</Link>
        </ShellSidebar>
      </ShellProvider>
    </MemoryRouter>,
  );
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
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: query === '(min-width: 1024px)',
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => true,
  }));
  function Layout() {
    const [compact, setCompact] = useState(false);
    return (
      <ShellProvider headerHeight="56px" compact={compact}>
        <ShellSidebar id="test-navigation" label="Menu de teste">
          <Link to="/destino">Destino</Link>
        </ShellSidebar>
        <button onClick={() => setCompact((value) => !value)}>Alternar CLI</button>
      </ShellProvider>
    );
  }
  render(
    <MemoryRouter>
      <Layout />
    </MemoryRouter>,
  );
  expect(screen.getByRole('button', { name: 'Recolher menu' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Alternar CLI' }));
  expect(document.querySelector('[data-slot="sidebar"]')?.getAttribute('data-collapsible')).toBe('icon');
  fireEvent.click(screen.getByRole('button', { name: 'Alternar CLI' }));
  expect(screen.getByRole('button', { name: 'Recolher menu' })).toBeTruthy();
});

it('o botão da pessoa é o mesmo nos shells: nome acessível do conteúdo, ícone user-circle da v4 e menu', () => {
  const view = (showName?: boolean) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ShellProfileButton name="Maria da Silva" label="Mari" showName={showName} />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Meu perfil</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const { rerender } = render(view());
  // Sem `showName`: o rótulo só para leitores de tela; o ícone de pessoa é decorativo.
  const button = screen.getByRole('button', { name: 'Mari' });
  expect(button.hasAttribute('aria-label')).toBe(false);
  expect(button.getAttribute('aria-haspopup')).toBe('menu');
  expect(button.querySelector('[data-symbol="circle-user"]')).not.toBeNull();
  expect(button.querySelector('[data-slot="avatar"]')).toBeNull();
  expect(button.querySelector('.sr-only')?.textContent).toBe('Mari');
  // Com `showName` (escritório, Super Admin e Portal): o nome visível ao lado da foto (só no celular ele fica para leitores
  // de tela), sem fundo no hover e no azul dos links no hover e com o menu aberto.
  rerender(view(true));
  const label = screen.getByRole('button', { name: 'Mari' }).querySelector('span.truncate')!;
  expect(label.classList.contains('sr-only')).toBe(false);
  expect(label.classList.contains('max-md:sr-only')).toBe(true);
  // Com o nome visível (computador), sem o ícone de pessoa; ele só aparece no celular, onde o nome fica oculto.
  expect(
    screen
      .getByRole('button', { name: 'Mari' })
      .querySelector('[data-symbol="circle-user"]')
      ?.classList.contains('md:hidden'),
  ).toBe(true);
  expect(label.className).toContain('group-hover/button:text-primary-text');
  expect(screen.getByRole('button', { name: 'Mari' }).className).toContain('hover:bg-transparent!');
  fireEvent.keyDown(screen.getByRole('button', { name: 'Mari' }), { key: 'Enter' });
  expect(screen.getByRole('menuitem', { name: 'Meu perfil' })).toBeTruthy();
});

it('a versão em uso tem o mesmo texto no escritório e no Super Admin e some sem versão', () => {
  const { container, rerender } = render(
    <ShellVersion version="2026.11.3" className="text-sa-sidebar-muted" />,
  );
  const version = screen.getByText('Versão 2026.11.3');
  expect(version.className).toContain('text-xs');
  expect(version.className).toContain('text-sa-sidebar-muted');
  rerender(<ShellVersion version={null} />);
  expect(container.innerHTML).toBe('');
});

it('no desktop, recolhe e expande pelo topo do próprio menu e lembra o menu recuado ao recarregar', () => {
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: query === '(min-width: 1024px)',
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => true,
  }));
  const shell = () => (
    <MemoryRouter>
      <ShellProvider headerHeight="56px">
        <ShellMenuTrigger controls="test-navigation" />
        <ShellSidebar id="test-navigation" label="Menu de teste">
          <Link to="/destino">Destino</Link>
        </ShellSidebar>
      </ShellProvider>
    </MemoryRouter>
  );
  const { unmount } = render(shell());
  // O botão do cabeçalho é só da gaveta (tablet e celular): no desktop há um único controle, no topo do menu.
  expect(screen.queryByRole('button', { name: 'Abrir menu' })).toBeNull();
  const navigation = screen.getByRole('navigation', { name: 'Menu de teste' });
  const collapse = screen.getByRole('button', { name: 'Recolher menu' });
  expect(collapse.querySelector('[data-symbol="sidebar"]')).toBeTruthy();
  fireEvent.click(collapse);
  const expand = screen.getByRole('button', { name: 'Expandir menu' });
  expect(expand.querySelector('[data-symbol="sidebar"]')).toBeTruthy();
  expect(navigation.contains(expand)).toBe(true);
  unmount();
  render(shell());
  expect(document.querySelector('[data-slot="sidebar"]')?.getAttribute('data-collapsible')).toBe('icon');
  fireEvent.click(screen.getByRole('button', { name: 'Expandir menu' }));
  cleanup();
  render(shell());
  expect(screen.getByRole('button', { name: 'Recolher menu' })).toBeTruthy();
});
