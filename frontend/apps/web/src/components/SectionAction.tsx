import type { ComponentProps } from 'react';
import { Icon, IconButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Ação no cabeçalho de uma seção, com o nome da ação na dica e no rótulo acessível. Botão e ícone com 16 px (`xs`, desde
 * 26/11/2026), na altura do título do cartão.
 */
export function SectionAction({ icon = 'pencil', className, ...props }: Omit<ComponentProps<typeof IconButton>, 'children' | 'icon' | 'variant'> & { icon?: 'pencil' | 'plus' }) {
  return (
    <IconButton {...props} variant="icon-link" className={cn('size-(--icon-xs) [&_:is(svg,[data-symbol])]:size-(--icon-xs)!', className)}>
      {/* Na grade de 20 do Fluent, o mais e o lápis já ocupam quase o mesmo espaço (cerca de 15 unidades). */}
      <Icon name={icon} />
    </IconButton>
  );
}
