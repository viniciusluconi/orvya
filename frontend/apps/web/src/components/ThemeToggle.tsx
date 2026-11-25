import { useSyncExternalStore } from 'react';
import { Icon, IconButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { HEADER_ICON_LOOK } from '@/layouts/headerIconButton';
import { DARK_MODE_ENABLED, getAppTheme, setAppTheme, subscribeAppTheme } from '@/lib/theme';

/**
 * Alternador de tema, comum ao app e ao Super Admin, com a preferência preservada ao navegar e recarregar. Um ícone por
 * vez, no mesmo botão redondo de 38 px do sino e do Adicionar (`HEADER_ICON_LOOK`): a lua no tema claro e o sol no
 * escuro, o tema que o clique ativa, como diz a dica. `role="switch"` com nome fixo: o estado vai em `aria-checked`.
 * Some enquanto o modo escuro estiver desligado (`DARK_MODE_ENABLED`).
 */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribeAppTheme, getAppTheme, () => 'light');
  const dark = theme === 'dark';
  if (!DARK_MODE_ENABLED) return null;
  return (
    <IconButton
      label={dark ? 'Ativar modo claro' : 'Ativar modo escuro'}
      role="switch"
      aria-checked={dark}
      aria-label="Modo escuro"
      data-slot="theme-switch"
      onClick={() => setAppTheme(dark ? 'light' : 'dark')}
      className={cn(HEADER_ICON_LOOK, className)}
    >
      <Icon name={dark ? 'sun' : 'moon'} />
    </IconButton>
  );
}
