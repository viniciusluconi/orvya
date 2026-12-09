import { forwardRef, type ComponentProps } from 'react';
import { Button, Icon } from '@orvya/ui';
import { ChevronDownIcon } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';

/*
 * Peças do cabeçalho e do rodapé comuns aos shells (escritório, Super Admin e Portal do Cliente), sem depender do menu
 * lateral: o botão do menu da pessoa e a versão em uso.
 */

/**
 * Botão do menu da pessoa no cabeçalho, o mesmo no escritório, no Super Admin e no Portal do Cliente: com o nome visível
 * (`showName`, no computador), só o nome e a seta, sem ícone (desde 26/11/2026); no celular e sem `showName`, o ícone de pessoa
 * (`circle-user`, só aqui; nas demais telas a pessoa segue com o `Avatar`) com 24 px de desenho
 * (caixa de 30 px; o círculo fica maior que o sino e o + de 18 px ao lado), o nome em 14 px no peso 300 a 9 px do círculo
 * e a seta com 10 px de largura (caixa de 16 px, a mesma do "Adicionar", desde 26/11/2026) a 8 px do nome, como no desenho do dono de 25/11/2026 (os 4 px entre as peças vêm da
 * regra global dos botões em global.css, que vence o `gap-*`; as margens do nome e da seta completam a conta), sem fundo no hover nem com o menu aberto; nesses estados, o nome e a seta ficam no azul
 * dos links (`--primary-text`). O nome acessível vem do conteúdo, sem `aria-label` (WCAG 2.5.3): com `showName` o nome
 * aparece ao lado da foto (no celular, só para leitores de tela); sem ele, fica só para leitores de tela. É o gatilho do `DropdownMenu` do shadcn (`asChild`), que acrescenta `aria-haspopup` e
 * `aria-expanded`.
 */
export const ShellProfileButton = forwardRef<
  HTMLButtonElement,
  ComponentProps<typeof Button> & {
    /** Nome completo. */
    name: string;
    /** Texto do botão (o nome acessível); padrão: `name` (ex.: o apelido da pessoa). */
    label?: string;
    showName?: boolean;
  }
>(function ShellProfileButton({ name, label = name, showName = false, className, ...props }, ref) {
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      size="icon-sm"
      data-profile-button=""
      className={cn(
        'ml-0! h-9 w-auto shrink-0 gap-1 rounded-full px-0.5 hover:bg-transparent! aria-expanded:bg-transparent!',
        showName && 'md:pr-1',
        className,
      )}
      {...props}
    >
      {/* Com o nome visível, sem o ícone de pessoa (desde 26/11/2026); o ícone fica só onde o nome não aparece (celular e
            sem `showName`), para o botão não ficar vazio. */}
      <Icon
        name="circle-user"
        size="lg"
        aria-hidden
        className={cn(
          'size-[30px]! group-hover/button:text-primary-text group-aria-expanded/button:text-primary-text',
          showName && 'md:hidden',
        )}
      />
      <span
        className={
          showName
            ? 'max-w-40 truncate text-sm font-normal md:ml-px text-foreground group-hover/button:text-primary-text group-aria-expanded/button:text-primary-text max-md:sr-only'
            : 'sr-only'
        }
      >
        {label}
      </span>
      <ChevronDownIcon
        aria-hidden
        className="size-4! ml-px! max-md:hidden group-hover/button:text-primary-text group-aria-expanded/button:text-primary-text"
      />
    </Button>
  );
});

/**
 * Versão em uso no rodapé do menu, com o mesmo texto no escritório, no Super Admin e nas telas públicas
 * (`PublicVersion`): "Versão X", em 12 px e na cor secundária. No menu escuro do Super Admin a cor vem de `className`.
 */
export function ShellVersion({ version, className }: { version?: string | null; className?: string }) {
  if (!version) return null;
  return (
    <p data-app-footer className={cn('m-0 px-4 py-3 text-center text-xs text-muted-foreground', className)}>
      Versão {version}
    </p>
  );
}
