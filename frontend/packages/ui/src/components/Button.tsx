import { forwardRef, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { cn } from '@orvya/ui/lib/utils';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';

export type ButtonProps = ComponentProps<typeof ShadButton> & {
  loading?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
  block?: boolean;
};

/** Ações do aplicativo usam as variantes shadcn e a escala compartilhada de tamanhos. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    loading,
    icon,
    iconRight,
    block,
    className,
    children,
    disabled,
    title,
    type = 'button',
    asChild,
    ...props
  },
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
  const block_ = (event: { preventDefault: () => void; stopPropagation: () => void }) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const guarded = explained
    ? {
        onClick: block_,
        onPointerDown: block_,
        // Gatilhos de menu também abrem pelas setas. Não repassa atalhos à ação desabilitada; Tab e Escape continuam nativos.
        onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
          if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) block_(event);
        },
      }
    : {};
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
        {loading ? <Spinner /> : hasText ? null : icon}
        {children}
        {/* Gatilho de menu com texto: a seta tem 16 px, a mesma do "Adicionar" do cabeçalho e do botão do perfil. */}
        {iconRight && hasText && props['aria-haspopup'] ? (
          <span className="inline-flex [&_svg]:size-4!">{iconRight}</span>
        ) : (
          iconRight
        )}
      </ShadButton>
    </Tooltip>
  );
});

/** Hover dos botões de ação: o mesmo cinza do hover dos botões secundários (`--action-hover`). */
export const actionHover = 'hover:bg-action-hover aria-expanded:bg-action-hover';

export const IconButton = forwardRef<HTMLButtonElement, ButtonProps & { label: string }>(function IconButton(
  { label, variant = 'ghost', size = 'icon-sm', className, ...props },
  ref,
) {
  return (
    <Button
      ref={ref}
      variant={variant}
      size={size}
      aria-label={label}
      title={label}
      className={cn(
        variant === 'ghost' && ['rounded-control-md', actionHover],
        // A caixa pintada de todas as variantes tem o mesmo tamanho: a borda transparente de 1px do botão, que o
        // `bg-clip-padding` recorta, some na variante primária (`border-0`) e deixaria o fundo 2px maior que o dos
        // vizinhos na fileira de ações do cabeçalho.
        variant === 'default' && 'border',
        className,
      )}
      {...props}
    />
  );
});

/**
 * "+" de adicionar ao lado de um campo (cadastrar título, envolver mais pessoas): a mesma caixa do botão de filtro, na
 * altura dos campos, com fundo cinza claro e o ícone em cinza escuro. No cabeçalho dos cartões, use o `SectionAction`, que
 * só mostra a caixa no hover; nas linhas de listas, o `RowActionButton`.
 */
export const BoxIconButton = forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, 'children' | 'icon' | 'variant' | 'size'> & {
    label: string;
    icon?: 'plus' | 'edit' | 'sync-alt';
    /** Sem fundo em repouso; a caixa aparece no hover e com o menu aberto. */ quiet?: boolean;
    /** Gira o ícone (ação em andamento, como a sincronização com o tribunal). */ spinning?: boolean;
  }
>(function BoxIconButton({ icon = 'plus', quiet, spinning, className, ...props }, ref) {
  // O desenho do `edit` ocupa mais da caixa do ícone que o do `plus`: com 17 px, os dois parecem do mesmo tamanho.
  return (
    <IconButton
      ref={ref}
      {...props}
      variant={quiet ? 'ghost' : 'filter'}
      size="icon-sm"
      className={cn(
        // Ao lado de um campo, o cinza escuro dos demais botões de ícone (23/12/2026, pedido do dono); sem fundo, o azul.
        quiet ? 'text-primary!' : 'text-secondary-foreground!',
        quiet && 'no-fill rounded-control-md! hover:bg-secondary aria-expanded:bg-secondary',
        className,
      )}
    >
      <Icon
        name={icon}
        aria-hidden
        className={cn(
          icon === 'edit' && 'size-[17px]!',
          spinning && 'animate-spin motion-reduce:animate-none',
        )}
      />
    </IconButton>
  );
});

/**
 * Fundo dos botões de ação das listagens: o cinza das ações (`--action-hover`), redondo,
 * no hover e com o menu ou o painel aberto (`aria-expanded`). O `!` vence o cinza claro que o `Button` dá aos botões
 * só de ícone que abrem menu.
 */
/**
 * Botões de atualizar e sincronizar (desde 16/12/2026): só o ícone, pequeno (14 px), em cinza, sem a caixa cinza dos
 * botões só de ícone e sem fundo no hover, com o menu aberto ou pressionado; o hover só escurece o ícone. O `no-fill` tira
 * o botão da regra global de fundo (styles/global.css) e os `!` vencem o hover redondo do `ghost`. O anel de foco fica.
 */
export const REFRESH_BUTTON =
  'no-fill bg-transparent! hover:bg-transparent! active:bg-transparent! aria-expanded:bg-transparent! text-muted-foreground hover:text-foreground [&_:is(svg,[data-symbol])]:size-3.5!';

export const rowActionHover = 'rounded-control-md hover:bg-action-hover! aria-expanded:bg-action-hover!';

/**
 * Botão de ação das listagens (concluir, prioridade, responsável, reagendar, editar, excluir, "Mais ações"…): o
 * `IconButton` com o fundo de `rowActionHover` em todos os estados, também quando é o gatilho de um menu.
 */
export const RowActionButton = forwardRef<HTMLButtonElement, ButtonProps & { label: string }>(
  function RowActionButton({ className, children, ...props }, ref) {
    return (
      <IconButton
        ref={ref}
        data-row-action=""
        variant="ghost"
        size="icon-sm"
        {...props}
        className={cn(rowActionHover, className)}
      >
        {children}
      </IconButton>
    );
  },
);

/**
 * Alça de arrastar das listas e tabelas reordenáveis (planos do Super Admin, atividades de um workflow): botão só de
 * ícone com a mesma caixa e o mesmo hover das ações de linha. Recebe os `attributes` e `listeners` do dnd-kit; o
 * `label` diz o que se reordena ("Reordenar <item>"). Sem dica flutuante, que acompanharia o ponteiro durante o arraste.
 */
export const DragHandle = forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, 'children' | 'variant' | 'size' | 'icon' | 'title'> & { label: string }
>(function DragHandle({ label, className, ...props }, ref) {
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      data-drag-handle=""
      {...props}
      className={cn('cursor-grab rounded-control-md active:cursor-grabbing', actionHover, className)}
    >
      <Icon name="grip-vertical" />
    </Button>
  );
});
