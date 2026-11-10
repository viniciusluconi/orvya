import type { ComponentProps } from 'react';
import { cn } from 'cn';

/** Superfície compartilhada dos cards e painéis, sem sombra de elevação. */
export function Panel({ as: Component = 'div', className, ...props }: ComponentProps<'div'> & {
  as?: 'div' | 'section' | 'article' | 'aside';
}) {
  return (
    <Component
      data-slot="panel"
      className={cn('rounded-lg border border-border bg-background shadow-none', className)}
      {...props}
    />
  );
}
