import { useSyncExternalStore } from 'react';
import { IconButton } from '@orvya/ui';
import { getAppTheme, setAppTheme, subscribeAppTheme } from '@/lib/theme';

/** Preferência comum ao app e ao Super Admin, preservada ao navegar e recarregar. */
export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeAppTheme, getAppTheme, () => 'light');
  const dark = theme === 'dark';
  return (
    <IconButton
      label={dark ? 'Ativar modo claro' : 'Ativar modo escuro'}
      variant="ghost"
      size="icon-sm"
      className="shrink-0 rounded-full"
      onClick={() => setAppTheme(dark ? 'light' : 'dark')}
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></> : <path d="M20.9 13.1A9 9 0 0 1 10.9 3.1 9 9 0 1 0 20.9 13.1Z" />}
      </svg>
    </IconButton>
  );
}
