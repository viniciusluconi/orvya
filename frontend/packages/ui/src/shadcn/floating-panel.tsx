import type { ComponentProps } from 'react';
import { Slot } from 'radix-ui';
import { cn } from 'cn';

/**
 * Aplica a moldura ao próprio painel, preservando o elemento que controla foco e posicionamento. Como os painéis do
 * shadcn nas cores do Orvya: 8 px de raio (`--radius-floating`), borda fina, a sombra suave `--shadow-floating` e
 * nenhuma seta apontando para o botão. A sombra é compartilhada por `[data-floating-panel]` (styles/global.css) e continua com o foco
 * dentro do painel.
 */
export function FloatingPanel({ className, ...props }: ComponentProps<typeof Slot.Root>) {
  return (
    <Slot.Root
      data-floating-panel=""
      {...props}
      className={cn(
        'rounded-floating border border-divider bg-popover text-popover-foreground shadow-(--shadow-floating) motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0',
        className,
      )}
    />
  );
}
