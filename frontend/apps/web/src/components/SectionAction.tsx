import type { ComponentProps } from 'react';
import { Icon, IconButton } from '@orvya/ui';

/** Ação no cabeçalho de uma seção, com o nome da ação na dica e no rótulo acessível. */
export function SectionAction({ icon = 'pencil', ...props }: Omit<ComponentProps<typeof IconButton>, 'children' | 'icon' | 'variant'> & { icon?: 'pencil' | 'plus' }) {
  return (
    <IconButton {...props} variant="icon-link">
      {/* Na grade de 640 unidades, o mais ocupa 384 e o lápis, cerca de 493: a escala iguala os dois. */}
      <Icon name={icon} className={icon === 'plus' ? 'scale-[calc(493/384)]' : undefined} />
    </IconButton>
  );
}
