import { useSyncExternalStore } from 'react';
import { Icon, Tooltip } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { getAppTheme, setAppTheme, subscribeAppTheme } from '@/lib/theme';

/**
 * Interruptor de tema em pílula, comum ao app e ao Super Admin, com a preferência preservada ao navegar e recarregar.
 * 36 × 18 px com o botão de 14 px, menor que o glifo de 20 px dos botões só de ícone do cabeçalho (pedido do
 * responsável). O sol e a lua ficam em 14 px, abaixo do menor degrau da escala (16 px), por exceção deste controle.
 * No claro, trilho cinza (o `--switch-off` dos interruptores, 3,7:1 com o fundo e com o sol branco), botão branco à
 * esquerda e o sol à direita; no escuro, trilho Marinho claro com contorno sutil, a lua à esquerda e o botão à direita.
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
        className={cn('relative mx-1 h-4.5 w-9 shrink-0 rounded-full bg-switch-off transition-colors duration-200 motion-reduce:transition-none dark:bg-muted dark:ring-1 dark:ring-white/20 dark:ring-inset', className)}
      >
        <Icon name="light_mode" className={cn('absolute top-0.5 right-1 size-3.5! text-white transition-opacity duration-200 motion-reduce:transition-none', dark && 'opacity-0')} />
        <Icon name="dark_mode" className={cn('absolute top-0.5 left-1 size-3.5! text-white transition-opacity duration-200 motion-reduce:transition-none', !dark && 'opacity-0')} />
        <span aria-hidden data-slot="theme-switch-thumb" className={cn('absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white transition-transform duration-200 ease-out motion-reduce:transition-none', dark && 'translate-x-4.5')} />
      </button>
    </Tooltip>
  );
}
