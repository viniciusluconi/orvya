import { useSyncExternalStore } from 'react';
import { Icon, Tooltip } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { getAppTheme, setAppTheme, subscribeAppTheme } from '@/lib/theme';

/**
 * Interruptor de tema em pílula, comum ao app e ao Super Admin, com a preferência preservada ao navegar e recarregar.
 * Trilho de 48 × 24 px no cinza claro do tema (`--muted`, com contorno sutil) e botão redondo de 20 px na cor de ação
 * (`--primary-action`, Azul Profundo no claro e Céu no escuro) com o ícone do tema atual no tom do texto sobre ação;
 * o ícone do outro tema fica no trilho, em Grafite (`--muted-foreground`). No claro, o botão com o sol fica à
 * esquerda e a lua à direita; no escuro, a lua vai no botão à direita e o sol fica à esquerda. Os ícones têm 14 px,
 * abaixo do menor degrau da escala (16 px), por exceção deste controle.
 * `role="switch"` com nome fixo: o estado vai em `aria-checked`, e a dica diz o que o clique faz.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribeAppTheme, getAppTheme, () => 'light');
  const dark = theme === 'dark';
  return (
    <Tooltip content={dark ? 'Ativar modo claro' : 'Ativar modo escuro'}>
      <button
        type="button"
        role="switch"
        aria-checked={dark}
        aria-label="Modo escuro"
        data-slot="theme-switch"
        onClick={() => setAppTheme(dark ? 'light' : 'dark')}
        className={cn('relative mx-1 h-6 w-12 shrink-0 rounded-full bg-muted ring-1 ring-border ring-inset transition-colors duration-200 motion-reduce:transition-none', className)}
      >
        <Icon
          name={dark ? 'light_mode' : 'dark_mode'}
          data-slot="theme-switch-idle"
          className={cn('absolute top-[5px] size-3.5! text-muted-foreground', dark ? 'left-1.5' : 'right-1.5')}
        />
        <span
          aria-hidden
          data-slot="theme-switch-thumb"
          className={cn(
            'absolute top-0.5 left-0.5 flex size-5 items-center justify-center rounded-full bg-primary-action text-primary-foreground transition-transform duration-200 ease-out motion-reduce:transition-none',
            dark && 'translate-x-6',
          )}
        >
          <Icon name={dark ? 'dark_mode' : 'light_mode'} className="size-3.5!" />
        </span>
      </button>
    </Tooltip>
  );
}
