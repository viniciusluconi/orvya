import { forwardRef, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { Spinner } from '@orvya/ui/shadcn/spinner';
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
        {/* Gatilho de menu com texto: a seta tem 16 px, a mesma do "Adicionar" do cabeçalho e do botão do perfil. */}
        {iconRight && hasText && props['aria-haspopup'] ? <span className="inline-flex [&_svg]:size-4!">{iconRight}</span> : iconRight}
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
  { className, children, ...props }, ref,
) {
  return <IconButton ref={ref} data-row-action="" variant="ghost" size="icon-sm" {...props} className={cn(rowActionHover, className)}>
    {children}
  </IconButton>;
});

