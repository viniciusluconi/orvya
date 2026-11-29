import type { ComponentProps } from 'react';
import { Icon, IconButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Ação no cabeçalho de uma seção, com o nome da ação na dica e no rótulo acessível. Botão de 16 px (`xs`, desde
 * 26/11/2026), na altura do título do cartão. No Material Symbols, o `edit` (edit_square) ocupa a caixa inteira e o `plus`
 * (add), só 70% dela. Para os dois parecerem do mesmo tamanho, com os cerca de 14 px de desenho de antes (29/11/2026), o
 * `edit` usa a caixa de 14 px e o `plus`, a de 18 px.
 */
const ICON_BOX = { edit: 'size-[14px]!', plus: 'size-[18px]!' } as const;
export function SectionAction({ icon = 'edit', className, ...props }: Omit<ComponentProps<typeof IconButton>, 'children' | 'icon' | 'variant'> & { icon?: 'edit' | 'plus' }) {
  return (
    <IconButton {...props} variant="icon-link" className={cn('size-(--icon-xs) overflow-visible', className)}>
      <Icon name={icon} className={ICON_BOX[icon]} />
    </IconButton>
  );
}
