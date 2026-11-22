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

it('mostra o ícone do tema atual no botão de ação e o do outro tema no trilho', () => {
  initializeAppTheme();
  render(<ThemeToggle />);
  const [toggle] = switches();
  const thumb = () => toggle.querySelector('[data-slot="theme-switch-thumb"]')!;
  const idle = () => toggle.querySelector('[data-slot="theme-switch-idle"]')!;
  expect(thumb().querySelector('[data-icon]')!.getAttribute('data-icon')).toBe('light_mode');
  expect(idle().getAttribute('data-icon')).toBe('dark_mode');
  expect(thumb().className).not.toContain('translate-x-6');
  fireEvent.click(toggle);
  expect(thumb().querySelector('[data-icon]')!.getAttribute('data-icon')).toBe('dark_mode');
  expect(idle().getAttribute('data-icon')).toBe('light_mode');
  expect(thumb().className).toContain('translate-x-6');
});

it('usa a paleta do app: trilho de 48 × 24 px em --muted e botão de 20 px em --primary-action', () => {
  initializeAppTheme();
  render(<ThemeToggle />);
  const [toggle] = switches();
  expect(toggle.className).toContain('h-6 w-12');
  expect(toggle.className).toContain('bg-muted');
  const thumb = toggle.querySelector('[data-slot="theme-switch-thumb"]')!;
  expect(thumb.className).toMatch(/\bsize-5\b/);
  expect(thumb.className).toContain('bg-primary-action');
  expect([...toggle.querySelectorAll<HTMLElement>('[data-icon]')].map((icon) => icon.className.includes('size-3.5!'))).toEqual([true, true]);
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
