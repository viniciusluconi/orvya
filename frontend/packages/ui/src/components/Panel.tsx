import type { ComponentProps } from 'react';
import { cn } from 'cn';

/**
 * Superfície compartilhada dos cards e painéis, sem sombra de elevação. O fundo é o do cartão (`bg-card`): no claro é o
 * branco da página; no escuro, o Marinho de superfície, o mesmo dos `Card` e dos `Kpi` ao lado.
 */
export function Panel({
  as: Component = 'div',
  className,
  ...props
}: ComponentProps<'div'> & {
  as?: 'div' | 'section' | 'article' | 'aside';
}) {
  return (
    <Component
      data-slot="panel"
      className={cn('rounded-lg border border-border bg-card text-card-foreground shadow-none', className)}
      {...props}
    />
  );
}
