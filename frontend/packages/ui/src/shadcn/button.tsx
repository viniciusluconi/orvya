import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

// Botões da identidade Orvya: 8 px de raio com o canto superior direito menor (--radius-notch), como a abertura do
// símbolo; ações principais em Azul Profundo com texto branco (5,8:1). Botões circulares (rounded-full) dispensam o recorte.

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-control-md rounded-tr-(--radius-notch) border border-transparent bg-clip-padding text-sm font-normal whitespace-nowrap transition-none outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive dark:aria-invalid:ring-destructive/40 [&_:is(svg,[data-symbol])]:pointer-events-none [&_:is(svg,[data-symbol])]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary-action text-primary-foreground hover:bg-primary-hover active:bg-primary-active",
        outline:
          "border-border hover:bg-input/50 hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:bg-muted",
        filter:
          "border-border bg-filter text-foreground hover:bg-filter-hover hover:text-foreground aria-expanded:bg-filter-hover aria-expanded:text-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary-text hover:text-primary-text-hover",
      },
      size: {
        default:
          "h-9 gap-1 px-1.5 text-sm has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-4",
        xs: "h-7 gap-1 rounded-control-sm px-1 text-xs has-data-[icon=inline-end]:pr-0.5 has-data-[icon=inline-start]:pl-0.5 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-3.5",
        sm: "h-8 gap-1 px-1.5 text-sm has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-4",
        lg: "h-10 gap-1 px-2.5 text-sm has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-4",
        // Botões só com ícone: o glifo acompanha o botão (≈55%), mesmo quando o ícone traz size próprio.
        icon: "size-9 [&_:is(svg,[data-symbol])]:size-5",
        "icon-xs": "size-7 rounded-control-sm [&_:is(svg,[data-symbol])]:size-4",
        "icon-sm": "size-8 [&_:is(svg,[data-symbol])]:size-4.5",
        "icon-lg": "size-10 [&_:is(svg,[data-symbol])]:size-5.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"
  // Menus só com ícone seguem os botões do cabeçalho, inclusive quando a tela pede outline.
  const iconMenu = size?.startsWith("icon") && props["aria-haspopup"] === "menu"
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
