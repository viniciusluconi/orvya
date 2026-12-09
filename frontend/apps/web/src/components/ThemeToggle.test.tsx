import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeToggle } from './ThemeToggle';
import { DARK_MODE_ENABLED, initializeAppTheme, setAppTheme, syncAppThemeRoute } from '@/lib/theme';

beforeEach(() => {
  window.history.replaceState(null, '', '/app/workspace');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.removeItem('orvya.theme');
  initializeAppTheme();
});

const isDark = () => document.documentElement.classList.contains('dark');

it('não mostra o alternador enquanto o modo escuro está desligado', () => {
  expect(DARK_MODE_ENABLED).toBe(false);
  initializeAppTheme();
  const { container } = render(<ThemeToggle />);
  expect(screen.queryByRole('switch', { name: 'Modo escuro' })).toBeNull();
  expect(container.innerHTML).toBe('');
});

it('padroniza o tema claro mesmo com a preferência escura salva, sem apagá-la', () => {
  localStorage.setItem('orvya.theme', 'dark');
  initializeAppTheme();
  expect(isDark()).toBe(false);
  expect(document.documentElement.style.colorScheme).toBe('light');
  expect(localStorage.getItem('orvya.theme')).toBe('dark');
  for (const path of ['/app/workspace', '/portal', '/superadmin', '/dev/styleguide']) {
    act(() => syncAppThemeRoute(path));
    expect(isDark()).toBe(false);
  }
});

it('continua claro ao receber a preferência escura de outra aba ou por código', () => {
  initializeAppTheme();
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'orvya.theme', newValue: 'dark' })));
  expect(isDark()).toBe(false);
  act(() => setAppTheme('dark'));
  expect(isDark()).toBe(false);
  expect(document.documentElement.style.colorScheme).toBe('light');
});
