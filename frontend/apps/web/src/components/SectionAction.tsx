import type { ComponentProps } from 'react';
import { Icon, IconButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Ação no cabeçalho de uma seção, com o nome da ação na dica e no rótulo acessível. Botão de 16 px (`xs`, desde
 * 26/11/2026), na altura do título do cartão. Os desenhos do Font Awesome 4.7 têm proporções diferentes: o `edit` é largo e
 * baixo, e o `plus`, quadrado e cheio. Para os dois parecerem do mesmo tamanho (28/11/2026), o `edit` usa a caixa de 18 px
 * (cerca de 14 px de altura de desenho); o `plus` segue com os 16 px de antes.
 */
const ICON_BOX = { edit: 'size-[18px]!', plus: 'size-(--icon-xs)!' } as const;
export function SectionAction({ icon = 'edit', className, ...props }: Omit<ComponentProps<typeof IconButton>, 'children' | 'icon' | 'variant'> & { icon?: 'edit' | 'plus' }) {
  return (
    <IconButton {...props} variant="icon-link" className={cn('size-(--icon-xs) overflow-visible', className)}>
      <Icon name={icon} className={ICON_BOX[icon]} />
    </IconButton>
  );
}
