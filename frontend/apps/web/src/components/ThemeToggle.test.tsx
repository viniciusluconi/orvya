import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeToggle } from './ThemeToggle';
import { initializeAppTheme, setAppTheme, syncAppThemeRoute } from '@/lib/theme';

beforeEach(() => { window.history.replaceState(null, '', '/app/workspace'); });

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.removeItem('orvya.theme'); initializeAppTheme(); });

/** Interruptores "Modo escuro" na ordem da tela, com o estado em `aria-checked`. */
const switches = () => screen.getAllByRole('switch', { name: 'Modo escuro' });
const checked = () => switches().map((element) => element.getAttribute('aria-checked'));

it('alterna os dois cabeçalhos e restaura a preferência salva', () => {
  initializeAppTheme();
  render(<><ThemeToggle /><ThemeToggle /></>);
  expect(checked()).toEqual(['false', 'false']);
  fireEvent.click(switches()[0]);
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(document.documentElement.style.colorScheme).toBe('dark');
  expect(checked()).toEqual(['true', 'true']);
  expect(localStorage.getItem('orvya.theme')).toBe('dark');
  document.documentElement.classList.remove('dark');
  initializeAppTheme();
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  fireEvent.click(switches()[1]);
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  expect(checked()).toEqual(['false', 'false']);
  expect(localStorage.getItem('orvya.theme')).toBe('light');
});

it('mostra o sol no claro e a lua no escuro, com o botão do lado oposto', () => {
  initializeAppTheme();
  render(<ThemeToggle />);
  const [toggle] = switches();
  const visible = () => [...toggle.querySelectorAll('[data-icon]')].filter((icon) => !icon.className.includes('opacity-0')).map((icon) => icon.getAttribute('data-icon'));
  const thumb = () => toggle.querySelector('[data-slot="theme-switch-thumb"]')!;
  expect(visible()).toEqual(['light_mode']);
  expect(thumb().className).not.toContain('translate-x-4.5');
  fireEvent.click(toggle);
  expect(visible()).toEqual(['dark_mode']);
  expect(thumb().className).toContain('translate-x-4.5');
});

it('fica discreto no cabeçalho: trilho de 36 × 18 px, botão de 14 px e ícones de 14 px', () => {
  initializeAppTheme();
  render(<ThemeToggle />);
  const [toggle] = switches();
  expect(toggle.className).toContain('h-4.5 w-9');
  expect(toggle.querySelector('[data-slot="theme-switch-thumb"]')!.className).toMatch(/\bsize-3\.5\b/);
  const icons = [...toggle.querySelectorAll<HTMLElement>('[data-icon]')];
  expect(icons.map((icon) => icon.className.includes('size-3.5!'))).toEqual([true, true]);
});

it('sincroniza alterações de outra aba', () => {
  initializeAppTheme();
  render(<ThemeToggle />);
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'orvya.theme', newValue: 'dark' })));
  expect(checked()).toEqual(['true']);
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'orvya.theme', newValue: 'light' })));
  expect(checked()).toEqual(['false']);
});

it('continua alternando se o navegador bloquear armazenamento', () => {
  initializeAppTheme();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Bloqueado'); });
  render(<ThemeToggle />);
  act(() => setAppTheme('dark'));
  expect(checked()).toEqual(['true']);
});

it('mantém rotas públicas claras sem apagar a preferência interna', () => {
  initializeAppTheme();
  render(<ThemeToggle />);
  act(() => setAppTheme('dark'));
  for (const path of ['/login', '/signup', '/privacidade', '/unknown']) {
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
