import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

/*
 * Avisos com fundo e borda do tom (azul claro por padrão), legíveis nos dois temas: a cor vem
 * misturada ao fundo do cartão (`color-mix`), sem cor fixa por tema. A mistura é em sRGB: em
 * oklch o `--card` acromático (`oklch(1 0 0)`) entra com matiz 0 e puxa o azul para rosa.
 * A borda vem de `--alert-border`, que também é o fundo dos botões neutros (outline, secundário e filtro) dentro do
 * aviso: o cinza claro deles destoava do fundo colorido. No hover, a mesma cor um pouco mais escura.
 */
const alertVariants = cva(
  "[&_[data-slot=button]:is([data-variant=outline],[data-variant=secondary],[data-variant=filter])]:bg-(--alert-border) [&_[data-slot=button]:is([data-variant=outline],[data-variant=secondary],[data-variant=filter]):hover]:bg-[color-mix(in_srgb,var(--alert-border),var(--foreground)_8%)] group/alert relative grid w-full gap-0.5 rounded-lg border border-(--alert-border) px-4 py-3 text-left text-sm has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-18 has-[>:is(svg,[data-symbol])]:grid-cols-[auto_1fr] has-[>:is(svg,[data-symbol])]:gap-x-3 *:[:is(svg,[data-symbol])]:row-span-2 *:[:is(svg,[data-symbol]):not([class*='size-'])]:size-5",
  {
    variants: {
      variant: {
        default:
          "[--alert-border:color-mix(in_srgb,var(--primary)_30%,transparent)] bg-[color-mix(in_srgb,var(--primary)_9%,var(--card))] text-foreground *:[:is(svg,[data-symbol])]:text-primary-text",
        destructive:
          "[--alert-border:color-mix(in_srgb,var(--destructive)_35%,transparent)] bg-[color-mix(in_srgb,var(--destructive)_8%,var(--card))] text-destructive *:data-[slot=alert-description]:text-destructive/90 *:[:is(svg,[data-symbol])]:text-current",
        warning:
          "[--alert-border:color-mix(in_srgb,var(--color-amber-400)_65%,transparent)] bg-[color-mix(in_srgb,var(--color-amber-400)_16%,var(--card))] text-foreground *:[:is(svg,[data-symbol])]:text-[var(--color-amber-700)] dark:*:[:is(svg,[data-symbol])]:text-[var(--color-amber-300)]",
        // O verde de status do tema (no claro, o mesmo emerald-600): no escuro ele clareia, e o aviso não some no Marinho.
        success:
          "[--alert-border:color-mix(in_srgb,var(--success)_35%,transparent)] bg-[color-mix(in_srgb,var(--success)_9%,var(--card))] text-foreground *:[:is(svg,[data-symbol])]:text-success",
        neutral: "[--alert-border:var(--border)] bg-muted text-foreground *:[:is(svg,[data-symbol])]:text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  )
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        "font-semibold group-has-[>:is(svg,[data-symbol])]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "text-sm text-balance text-ink-neutral/85 md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4",
        className
      )}
      {...props}
    />
  )
}

function AlertAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-action"
      className={cn("absolute top-1.5 right-2", className)}
      {...props}
    />
  )
}

export { Alert, AlertTitle, AlertDescription, AlertAction }
