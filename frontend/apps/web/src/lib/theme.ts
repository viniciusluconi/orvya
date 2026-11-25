/** Bibliotecas de canvas (terminal) precisam de sRGB; o preset fornece as cores em OKLCH. */
export function themeColor(name: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const context = document.createElement('canvas').getContext('2d');
  if (!value || !context) return undefined;
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const channels = Array.from(context.getImageData(0, 0, 1, 1).data);
  if (channels[3] === 255) channels.pop();
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Modo escuro desligado: o app, o portal e o Super Admin ficam sempre no tema claro e o alternador (`ThemeToggle`) não
 * aparece. A preferência salva continua guardada e volta a valer se o modo escuro for religado.
 */
export const DARK_MODE_ENABLED: boolean = false;

const THEME_KEY = 'orvya.theme';
const THEME_EVENT = 'orvya:theme-change';
export type AppTheme = 'light' | 'dark';
let preference: AppTheme = 'light';
let pathname = window.location.pathname;
let storageListening = false;
function onThemeStorage(event: StorageEvent) {
  if (event.key !== THEME_KEY && event.key !== null) return;
  preference = event.newValue === 'dark' ? 'dark' : 'light';
  applyAppTheme(preference);
  window.dispatchEvent(new Event(THEME_EVENT));
}

/** Apenas as áreas internas podem usar o tema escolhido; inclui portais e overlays. */
export function syncAppThemeRoute(path: string) {
  pathname = path;
  applyAppTheme(preference);
  window.dispatchEvent(new Event(THEME_EVENT));
}

export function setAppTheme(theme: AppTheme) {
  preference = theme;
  applyAppTheme(theme);
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* A alternância funciona mesmo sem armazenamento. */ }
  window.dispatchEvent(new Event(THEME_EVENT));
}

function applyAppTheme(theme: AppTheme) {
  if (!DARK_MODE_ENABLED || (!/^\/(app|superadmin|portal)(\/|$)/.test(pathname) && pathname !== '/dev/styleguide')) theme = 'light';
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
  // Barra do navegador no celular: o azul do botão primário, o mesmo nos dois temas (o `--primary` do escuro é o Céu,
  // claro demais sobre o cabeçalho Marinho).
  const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColorMeta) {
    const primary = getComputedStyle(document.documentElement).getPropertyValue('--button-primary').trim();
    if (primary) themeColorMeta.content = primary;
  }
}

/** Aplica a preferência antes da primeira renderização do aplicativo. */
export function initializeAppTheme() {
  if (!storageListening) {
    window.addEventListener('storage', onThemeStorage);
    storageListening = true;
  }
  let theme: AppTheme = 'light';
  try { if (localStorage.getItem(THEME_KEY) === 'dark') theme = 'dark'; } catch { /* Usa o tema claro. */ }
  preference = theme;
  pathname = window.location.pathname;
  applyAppTheme(theme);
}

export function getAppTheme(): AppTheme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

export function subscribeAppTheme(listener: () => void) {
  window.addEventListener(THEME_EVENT, listener);
  return () => {
    window.removeEventListener(THEME_EVENT, listener);
  };
}
