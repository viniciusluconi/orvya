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
        {iconRight}
      </ShadButton>
    </Tooltip>
  );
});

/** Hover dos botões de ação: um cinza da mesma paleta, pouco mais escuro que o hover das linhas (`--muted`). */
export const actionHover = 'hover:bg-action-hover aria-expanded:bg-action-hover';

export const IconButton = forwardRef<HTMLButtonElement, ButtonProps & { label: string }>(function IconButton(
  { label, variant = 'ghost', size = 'icon-sm', className, ...props }, ref,
) {
  return <Button ref={ref} variant={variant} size={size} aria-label={label} title={label} className={cn(variant === 'ghost' && ['rounded-full', actionHover], className)} {...props} />;
});
