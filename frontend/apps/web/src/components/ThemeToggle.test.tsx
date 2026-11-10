import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeToggle } from './ThemeToggle';
import { initializeAppTheme, setAppTheme, syncAppThemeRoute } from '@/lib/theme';

beforeEach(() => { window.history.replaceState(null, '', '/app/workspace'); });

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.removeItem('orvya.theme'); initializeAppTheme(); });

it('alterna os dois cabeçalhos e restaura a preferência salva', () => {
  initializeAppTheme();
  render(<><ThemeToggle /><ThemeToggle /></>);
  fireEvent.click(screen.getAllByRole('button', { name: 'Ativar modo escuro' })[0]);
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(document.documentElement.style.colorScheme).toBe('dark');
  expect(screen.getAllByRole('button', { name: 'Ativar modo claro' })).toHaveLength(2);
  expect(localStorage.getItem('orvya.theme')).toBe('dark');
  document.documentElement.classList.remove('dark');
  initializeAppTheme();
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  fireEvent.click(screen.getAllByRole('button', { name: 'Ativar modo claro' })[1]);
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  expect(localStorage.getItem('orvya.theme')).toBe('light');
});

it('sincroniza alterações de outra aba', () => {
  initializeAppTheme();
  render(<ThemeToggle />);
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'orvya.theme', newValue: 'dark' })));
  expect(screen.getByRole('button', { name: 'Ativar modo claro' })).toBeTruthy();
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'orvya.theme', newValue: 'light' })));
  expect(screen.getByRole('button', { name: 'Ativar modo escuro' })).toBeTruthy();
});

it('continua alternando se o navegador bloquear armazenamento', () => {
  initializeAppTheme();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Bloqueado'); });
  render(<ThemeToggle />);
  act(() => setAppTheme('dark'));
  expect(screen.getByRole('button', { name: 'Ativar modo claro' })).toBeTruthy();
});

it('mantém rotas públicas claras sem apagar a preferência interna', () => {
  initializeAppTheme();
  render(<ThemeToggle />);
  act(() => setAppTheme('dark'));
  for (const path of ['/login', '/signup', '/privacidade', '/assinar/token', '/verificar', '/unknown']) {
    act(() => syncAppThemeRoute(path));
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(localStorage.getItem('orvya.theme')).toBe('dark');
  }
  act(() => syncAppThemeRoute('/portal'));
  expect(document.documentElement.style.colorScheme).toBe('dark');
  act(() => syncAppThemeRoute('/login'));
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'orvya.theme', newValue: 'dark' })));
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  act(() => syncAppThemeRoute('/superadmin'));
  expect(document.documentElement.classList.contains('dark')).toBe(true);
});
