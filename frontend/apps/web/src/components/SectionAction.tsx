import type { ComponentProps } from 'react';
import { BoxIconButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Ação no cabeçalho de uma seção (editar ou adicionar), com o nome da ação na dica e no rótulo acessível: o `BoxIconButton`
 * sem fundo em repouso, para não disputar atenção com os títulos; a caixa cinza aparece no hover e com o menu aberto. As
 * margens negativas mantêm a altura do cabeçalho e alinham o ícone à borda do conteúdo.
 */
export function SectionAction({ icon = 'edit', className, ...props }: ComponentProps<typeof BoxIconButton>) {
  return <BoxIconButton quiet {...props} icon={icon} className={cn('-my-2 -mr-2.5', className)} />;
}
