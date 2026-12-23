import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Slot } from 'radix-ui';

// Botões no desenho do Astrea, sem tamanho "default": o compacto (sm) é o padrão, com 38 px de altura e 8 px de raio nos
// quatro cantos (--radius-control-*); xs com 31 px e lg com 40 px. Os botões com fundo (primário, outline, secundário,
// filtro e destrutivo) têm 20 px de padding lateral (16 px no xs). Todos os botões, inclusive os de texto (ghost e link),
// têm texto de 12 px no peso 600, em caixa alta, com 0,7 px entre as letras (styles/global.css); só os
// `size="inline"` seguem o texto em volta. Só ícone: icon-sm (38 px) é o
// padrão. Ícones pela escala --icon-*: 18 px junto do texto (16 px no xs) e, nos botões só de ícone, 20 px no icon-sm,
// 18 px no icon-xs e 24 px no icon-lg (≈55–60% do botão).
// Ação principal no azul do botão primário (`--button-primary`, o Azul Profundo nos dois temas), sem borda externa (só o
// fundo azul, desde 25/11/2026), com texto branco e o
// hover do Astrea (80% de opacidade); outline, secundário e filtro no cinza claro (--secondary) com o texto no cinza 600;
// destrutivo em vermelho sólido com texto branco.

/** Botão neutro do Astrea: cinza claro sem borda, texto no cinza 600 (--secondary-foreground) e o hover um pouco mais escuro. */
const neutralVariant =
  'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--ink-neutral)_6%)] aria-expanded:bg-[color-mix(in_oklch,var(--secondary),var(--ink-neutral)_6%)]';
/** Variantes com a tipografia e o padding dos botões do Astrea (as com fundo e o "Cancelar" dos modais, só texto). */
const filledVariants = ['default', 'outline', 'secondary', 'filter', 'destructive', 'cancel'] as const;

// Botões em pílula (raio cheio) em todo o app e no Super Admin, como os do HubSpot (17/12/2026; antes, o raio dos
// controles, --radius-control-md/sm, que segue nos campos).
const buttonVariants = cva(
  'group/button inline-flex shrink-0 items-center justify-center rounded-control-md border border-transparent bg-clip-padding text-sm font-normal whitespace-nowrap transition-none outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive dark:aria-invalid:ring-destructive/40 [&_:is(svg,[data-symbol])]:pointer-events-none [&_:is(svg,[data-symbol])]:shrink-0',
  {
    variants: {
      variant: {
        default:
          'border-0 bg-button-primary text-[color:var(--identity-primary-foreground)] transition-opacity [&:hover:not([aria-disabled=true])]:opacity-80 aria-expanded:opacity-80',
        outline: neutralVariant,
        filter: neutralVariant,
        secondary: neutralVariant,
        ghost: '',
        // "Cancelar" que só fecha o modal, o diálogo ou a gaveta: a mesma tipografia dos botões com fundo, só o texto no
        // cinza 600, sem fundo, e o hover escurece o texto para a cor do texto.
        cancel:
          'bg-transparent text-secondary-foreground hover:text-foreground aria-expanded:text-foreground',
        destructive:
          'bg-[color:var(--identity-danger)] text-[color:var(--identity-primary-foreground)] transition-opacity [&:hover:not([aria-disabled=true])]:opacity-80 aria-expanded:opacity-80',
        link: 'text-primary hover:text-primary-text-hover',
        'icon-link': 'rounded-control-md text-primary hover:text-blue-500 dark:hover:text-blue-200',
      },
      size: {
        xs: "h-(--control-h-sm) gap-1 rounded-control-md px-2.5 text-xs [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-(--icon-xs)",
        sm: "h-(--control-h-md) gap-1 px-3.5 text-sm [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-(--icon-sm)",
        lg: "h-(--control-h-lg) gap-1 px-4 text-sm has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-(--icon-sm)",
        // Ação em texto, na linha do conteúdo (ao lado do rótulo de um campo, numa frase, num cartão): sem a altura dos
        // controles nem o respiro lateral, quebrando linha como o texto em volta. Use com a variante `link`.
        inline:
          "h-auto gap-1 rounded-sm p-0 text-left whitespace-normal [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-(--icon-sm)",
        // Botões só com ícone: o glifo acompanha o botão (≈55–60%), mesmo quando o ícone traz size próprio.
        'icon-xs': 'size-(--control-h-sm) rounded-control-md [&_:is(svg,[data-symbol])]:size-(--icon-sm)',
        'icon-sm': 'size-(--control-h-md) [&_:is(svg,[data-symbol])]:size-(--icon-md)',
        'icon-lg': 'size-(--control-h-lg) [&_:is(svg,[data-symbol])]:size-(--icon-lg)',
      },
    },
    compoundVariants: [
      // Padding lateral dos botões com fundo do Astrea: 20 px (16 px no xs).
      { variant: [...filledVariants], size: ['sm', 'lg'], className: 'px-5' },
      { variant: [...filledVariants], size: 'xs', className: 'px-4' },
      {
        variant: 'ghost',
        size: ['xs', 'sm', 'lg', 'inline'],
        className: 'text-primary underline-offset-4 hover:underline',
      },
      {
        variant: 'ghost',
        size: ['icon-xs', 'icon-sm', 'icon-lg'],
        // Hover dos botões de ação no cinza do hover dos secundários (--action-hover), como o IconButton.
        className:
          'hover:bg-action-hover hover:text-foreground aria-expanded:bg-action-hover aria-expanded:text-foreground',
      },
    ],
    defaultVariants: {
      variant: 'default',
      size: 'sm',
    },
  },
);

/**
 * O CSS ajusta a altura das letras nos botões em caixa alta. Os trechos
 * de texto seguidos ficam num `span` só, para não separar as palavras nem pegar o espaço entre itens do botão. Os
 * elementos (ícones, setas, contadores) ficam como estão.
 */
function withLabel(children: React.ReactNode): React.ReactNode {
  const out: React.ReactNode[] = [];
  let run: (string | number)[] = [];
  const flush = () => {
    if (run.length)
      out.push(
        <span key={`label-${out.length}`} data-slot="button-label">
          {run}
        </span>,
      );
    run = [];
  };
  for (const child of React.Children.toArray(children)) {
    if (typeof child === 'string' || typeof child === 'number') run.push(child);
    else {
      flush();
      out.push(child);
    }
  }
  flush();
  return out;
}

/** Texto do botão, dos trechos de texto diretos (ou do filho, com `asChild`). */
function textOf(children: React.ReactNode): string {
  return React.Children.toArray(children)
    .filter((c) => typeof c === 'string' || typeof c === 'number')
    .join('');
}

function Button({
  className,
  variant = 'default',
  size = 'sm',
  asChild = false,
  children,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';
  // Menus só com ícone seguem os demais botões só de ícone (desde 05/12/2026; antes, redondos), mesmo quando a tela
  // pede outline. Ficam de fora os mesmos que o CSS dos botões só de ícone já poupa: o primário e o destrutivo, que
  // marcam a ação principal da página (o "Adicionar" dos cabeçalhos de detalhe) e precisam manter a cor.
  const iconMenu =
    !['icon-link', 'default', 'destructive'].includes(variant ?? '') &&
    size?.startsWith('icon') &&
    props['aria-haspopup'] === 'menu';
  const resolvedVariant = iconMenu ? 'ghost' : variant;
  // Links em frases (`size="inline"`) seguem o texto em volta. Com `asChild`, o texto é o do filho (ex.: <Link>).
  let content = children;
  if (size !== 'inline') {
    if (!asChild) content = withLabel(children);
    else if (
      React.isValidElement<{ children?: React.ReactNode }>(children) &&
      children.props.children != null
    )
      content = React.cloneElement(children, undefined, withLabel(children.props.children));
  }

  // Botões "Excluir…" e "Cancelar …" (cancelar a atividade, a fatura, a assinatura; não o "Cancelar" sozinho, que só
  // fecha) ficam marcados para o rodapé dos modais pintar o texto de vermelho (styles/global.css).
  const text =
    asChild && React.isValidElement<{ children?: React.ReactNode }>(children)
      ? textOf(children.props.children)
      : textOf(children);
  const deletes = /^\s*(?:excluir\b|cancelar\s+\S)/i.test(text);

  return (
    <Comp
      data-slot="button"
      data-variant={resolvedVariant}
      data-delete={deletes || undefined}
      data-size={size}
      className={cn(buttonVariants({ variant: resolvedVariant, size, className }))}
      {...props}
    >
      {content}
    </Comp>
  );
}

export { Button, buttonVariants };
