import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

// Botões da identidade Orvya, sem tamanho "default": o compacto (sm) é o padrão, com 38 px de altura, 14 px de padding
// lateral e 6 px de raio nos quatro cantos (--radius-control-*); xs com 31 px e 10 px, lg com 40 px e 16 px. Só ícone: icon-sm
// (38 px) é o padrão. Ícones pela escala --icon-*: 18 px junto do texto de 14 px (16 px no xs, de texto 12 px) e, nos
// botões só de ícone, 20 px no icon-sm, 18 px no icon-xs e 24 px no icon-lg (≈55–60% do botão).
// Ações principais no azul do botão primário (`--button-primary`, o Azul Profundo nos dois temas) com texto branco.

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-control-md border border-transparent bg-clip-padding text-sm font-normal whitespace-nowrap transition-none outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive dark:aria-invalid:ring-destructive/40 [&_:is(svg,[data-symbol])]:pointer-events-none [&_:is(svg,[data-symbol])]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-button-primary bg-button-primary text-[color:var(--identity-primary-foreground)] hover:border-button-primary-hover hover:bg-button-primary-hover active:border-button-primary-active active:bg-button-primary-active",
        outline:
          "border-current hover:bg-input/50 hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:bg-muted",
        filter:
          "border-filter-border bg-filter text-foreground hover:bg-filter-hover hover:text-foreground aria-expanded:bg-filter-hover aria-expanded:text-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--ink-neutral)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost: "",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary-text hover:text-primary-text-hover",
        "icon-link": "rounded-full text-primary hover:text-blue-500 dark:hover:text-blue-200",
      },
      size: {
        xs: "h-(--control-h-sm) gap-1 rounded-control-sm px-2.5 text-xs [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-(--icon-xs)",
        sm: "h-(--control-h-md) gap-1 px-3.5 text-sm [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-(--icon-sm)",
        lg: "h-(--control-h-lg) gap-1 px-4 text-sm has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-(--icon-sm)",
        // Ação em texto, na linha do conteúdo (ao lado do rótulo de um campo, numa frase, num cartão): sem a altura dos
        // controles nem o respiro lateral, quebrando linha como o texto em volta. Use com a variante `link`.
        inline: "h-auto gap-1 rounded-sm p-0 text-left whitespace-normal [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-(--icon-sm)",
        // Botões só com ícone: o glifo acompanha o botão (≈55–60%), mesmo quando o ícone traz size próprio.
        "icon-xs": "size-(--control-h-sm) rounded-control-sm [&_:is(svg,[data-symbol])]:size-(--icon-sm)",
        "icon-sm": "size-(--control-h-md) [&_:is(svg,[data-symbol])]:size-(--icon-md)",
        "icon-lg": "size-(--control-h-lg) [&_:is(svg,[data-symbol])]:size-(--icon-lg)",
      },
    },
    compoundVariants: [
      {
        variant: "ghost",
        size: ["xs", "sm", "lg", "inline"],
        className: "text-primary-text underline-offset-4 hover:underline",
      },
      {
        variant: "ghost",
        size: ["icon-xs", "icon-sm", "icon-lg"],
        className: "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "sm",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "sm",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"
  // Menus só com ícone seguem os botões do cabeçalho, inclusive quando a tela pede outline.
  const iconMenu = variant !== "icon-link" && size?.startsWith("icon") && props["aria-haspopup"] === "menu"
  const resolvedVariant = iconMenu ? "ghost" : variant

  return (
    <Comp
      data-slot="button"
      data-variant={resolvedVariant}
      data-size={size}
      className={cn(
        buttonVariants({ variant: resolvedVariant, size, className }),
        iconMenu && "rounded-full border-0 bg-transparent hover:bg-muted aria-expanded:bg-muted"
      )}
      {...props}
    />
  )
}

export { Button, buttonVariants }
