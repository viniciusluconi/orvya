import { forwardRef, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { Tooltip as TooltipRoot, TooltipContent, TooltipProvider, TooltipTrigger } from '@orvya/ui/shadcn/tooltip';
import { InfoIcon } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { Tooltip } from './Tooltip';

export type ButtonProps = ComponentProps<typeof ShadButton> & {
  loading?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
  block?: boolean;
};

/** Ações do aplicativo usam as variantes shadcn e a escala compartilhada de tamanhos. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { loading, icon, iconRight, block, className, children, disabled, title, type = 'button', asChild, ...props },
  ref,
) {
  // Com `asChild` o Slot exige um único elemento (ex.: <Link>): ícones e carregamento ficam a cargo do filho.
  if (asChild)
    return (
      <Tooltip content={title}>
        <ShadButton {...props} ref={ref} asChild className={cn(block && 'w-full', className)}>
          {children}
        </ShadButton>
      </Tooltip>
    );
  // Desabilitado com motivo (`title` diferente do nome acessível): `aria-disabled` mantém foco e hover para a dica
  // aparecer; o `disabled` nativo tira o botão do teclado e o `pointer-events: none` impede o tooltip.
  const explained = !!disabled && !loading && !!title && title !== props['aria-label'];
  const hasText = children !== undefined && children !== null && children !== false && children !== '';
  const block_ = (event: { preventDefault: () => void; stopPropagation: () => void }) => { event.preventDefault(); event.stopPropagation(); };
  const guarded = explained ? {
    onClick: block_,
    onPointerDown: block_,
    // Gatilhos de menu também abrem pelas setas. Não repassa atalhos à ação desabilitada; Tab e Escape continuam nativos.
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => { if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) block_(event); },
  } : {};
  return (
    <Tooltip content={title}>
      <ShadButton
        {...props}
        {...guarded}
        ref={ref}
        type={type}
        className={cn(block && 'w-full', explained && 'cursor-not-allowed opacity-50', className)}
        disabled={explained ? undefined : disabled || loading}
        aria-disabled={explained || undefined}
        aria-busy={loading || undefined}
      >
        {/* Botão com texto não leva ícone: o `icon` só aparece quando não há texto (botões só de ícone). */}
        {loading ? <Spinner role={undefined} aria-label={undefined} aria-hidden /> : hasText ? null : icon}
        {children}
        {iconRight}
      </ShadButton>
    </Tooltip>
  );
});

/** Hover dos botões de ação: o mesmo cinza do hover dos botões secundários (`--action-hover`). */
export const actionHover = 'hover:bg-action-hover aria-expanded:bg-action-hover';

export const IconButton = forwardRef<HTMLButtonElement, ButtonProps & { label: string }>(function IconButton(
  { label, variant = 'ghost', size = 'icon-sm', className, ...props }, ref,
) {
  return <Button ref={ref} variant={variant} size={size} aria-label={label} title={label} className={cn(variant === 'ghost' && ['rounded-full', actionHover], className)} {...props} />;
});

/**
 * Fundo dos botões de ação das listagens: o cinza das ações (`--action-hover`), redondo, o mesmo do "Concluir tarefa",
 * no hover e com o menu ou o painel aberto (`aria-expanded`). O `!` vence o cinza claro que o `Button` dá aos botões
 * só de ícone que abrem menu.
 */
export const rowActionHover = 'rounded-full hover:bg-action-hover! aria-expanded:bg-action-hover!';

/**
 * Botão de ação das listagens (concluir, prioridade, responsável, reagendar, editar, excluir, "Mais ações"…): o
 * `IconButton` com o fundo de `rowActionHover` em todos os estados, também quando é o gatilho de um menu.
 */
export const RowActionButton = forwardRef<HTMLButtonElement, ButtonProps & { label: string }>(function RowActionButton(
  { className, ...props }, ref,
) {
  return <IconButton ref={ref} variant="ghost" size="icon-sm" {...props} className={cn(rowActionHover, className)} />;
});

/** Telas sem hover (celular, tablet): a dica não abre ao passar o dedo, só pelo toque. */
const touchOnly = () => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)').matches;

/**
 * Botão de ajuda ⓘ, o mesmo nos campos (`labelExtra` do `Field`), nos indicadores e nos blocos: a explicação abre na
 * dica ao passar o mouse e no foco do teclado e, nas telas de toque, no toque, que também a fecha (a dica comum do
 * Radix não abre pelo toque). O nome do botão é a própria explicação; com `label`, um nome curto e a explicação como
 * descrição. Mesmo desenho do `IconButton` de 31 px; `className` ajusta a cor ao contexto (ex.: Grafite ao lado de
 * texto secundário).
 */
export function HelpButton({ help, label, className }: { help: string; label?: string; className?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // O Radix fecha a dica no pointerdown: o estado de antes do toque decide se ele abre ou fecha.
  const wasOpen = useRef(false);
  return (
    <TooltipProvider>
      <TooltipRoot open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <ShadButton
            type="button"
            variant="ghost"
            size="icon-xs"
            data-slot="help-button"
            aria-label={label ?? help}
            aria-describedby={open && label && label !== help ? id : undefined}
            className={cn('rounded-full', actionHover, className)}
            onPointerDown={() => { wasOpen.current = open; }}
            onClick={(event) => {
              if (!touchOnly()) return;
              // Sem o preventDefault, o Radix fecharia a dica logo depois de abrir.
              event.preventDefault();
              setOpen(!wasOpen.current);
            }}
          >
            <InfoIcon />
          </ShadButton>
        </TooltipTrigger>
        <TooltipContent id={id} side="top">{help}</TooltipContent>
      </TooltipRoot>
    </TooltipProvider>
  );
}
