import { forwardRef, type ComponentProps } from 'react';
import { Avatar } from '@orvya/ui';
import { ChevronDownIcon } from '@orvya/ui/icons';
import { Button } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';

/*
 * Peças do cabeçalho e do rodapé comuns aos shells (escritório, Super Admin e Portal do Cliente), sem depender do menu
 * lateral: o botão do menu da pessoa e a versão em uso.
 */

/**
 * Botão do menu da pessoa no cabeçalho, o mesmo no escritório, no Super Admin e no Portal do Cliente: a foto (ou as
 * iniciais), o nome e a seta. O nome acessível vem do conteúdo, sem `aria-label` (WCAG 2.5.3): com `showName` o nome
 * aparece ao lado da foto (no celular, só para leitores de tela); sem ele, fica só para leitores de tela, no cabeçalho
 * mais denso do escritório. É o gatilho do `DropdownMenu` do shadcn (`asChild`), que acrescenta `aria-haspopup` e
 * `aria-expanded`.
 */
export const ShellProfileButton = forwardRef<HTMLButtonElement, ComponentProps<typeof Button> & {
  /** Nome completo, de onde saem as iniciais do avatar. */
  name: string;
  /** Texto do botão (o nome acessível); padrão: `name` (ex.: o apelido da pessoa). */
  label?: string;
  photo?: string;
  showName?: boolean;
}>(
  function ShellProfileButton({ name, label = name, photo, showName = false, className, ...props }, ref) {
    return (
      <Button
        ref={ref}
        type="button"
        variant="ghost"
        size="icon-sm"
        data-profile-button=""
        className={cn('ml-0! h-9 w-auto shrink-0 gap-1 rounded-full px-0.5 hover:bg-muted! aria-expanded:bg-muted', showName && 'sm:gap-2 sm:pr-2', className)}
        {...props}
      >
        <Avatar name={name} src={photo} decorative tooltip={false} className="size-8" fallbackClassName="size-8 self-center text-xs leading-normal" />
        <span className={showName ? 'max-w-40 truncate text-sm font-normal text-foreground max-sm:sr-only' : 'sr-only'}>{label}</span>
        <ChevronDownIcon aria-hidden className="max-md:hidden" />
      </Button>
    );
  },
);

/**
 * Versão em uso no rodapé do menu, com o mesmo texto no escritório, no Super Admin e nas telas públicas
 * (`PublicVersion`): "Versão X", em 12 px e na cor secundária. No menu escuro do Super Admin a cor vem de `className`.
 */
export function ShellVersion({ version, className }: { version?: string | null; className?: string }) {
  if (!version) return null;
  return <p data-app-footer className={cn('m-0 px-4 py-3 text-center text-xs text-muted-foreground', className)}>Versão {version}</p>;
}
