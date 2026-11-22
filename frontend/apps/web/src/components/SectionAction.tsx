import type { ComponentProps } from 'react';
import { Icon, IconButton } from '@orvya/ui';

/** Ação no cabeçalho de uma seção, com o nome da ação na dica e no rótulo acessível. */
export function SectionAction({ icon = 'edit', ...props }: Omit<ComponentProps<typeof IconButton>, 'children' | 'icon' | 'variant'> & { icon?: 'edit' | 'add' }) {
  return (
    <IconButton {...props} variant="icon-link">
      {/* Na grade de 960 unidades, o mais ocupa 560 e o lápis ocupa 720. */}
      <Icon name={icon} className={icon === 'add' ? 'scale-[calc(720/560)]' : undefined} />
    </IconButton>
  );
}
