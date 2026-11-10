import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

/*
 * Avisos com fundo e borda do tom (azul claro por padrão), legíveis nos dois temas: a cor vem
 * misturada ao fundo do cartão (`color-mix`), sem cor fixa por tema. A mistura é em sRGB: em
 * oklch o `--card` acromático (`oklch(1 0 0)`) entra com matiz 0 e puxa o azul para rosa.
 */
const alertVariants = cva(
  "group/alert relative grid w-full gap-0.5 rounded-lg border px-4 py-3 text-left text-sm has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-18 has-[>:is(svg,[data-symbol])]:grid-cols-[auto_1fr] has-[>:is(svg,[data-symbol])]:gap-x-3 *:[:is(svg,[data-symbol])]:row-span-2 *:[:is(svg,[data-symbol])]:translate-y-0.5 *:[:is(svg,[data-symbol]):not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "border-[color-mix(in_srgb,var(--primary)_30%,transparent)] bg-[color-mix(in_srgb,var(--primary)_9%,var(--card))] text-foreground *:[:is(svg,[data-symbol])]:text-primary-text",
        destructive:
          "border-[color-mix(in_srgb,var(--destructive)_35%,transparent)] bg-[color-mix(in_srgb,var(--destructive)_8%,var(--card))] text-destructive *:data-[slot=alert-description]:text-destructive/90 *:[:is(svg,[data-symbol])]:text-current",
        warning:
          "border-[color-mix(in_srgb,var(--color-amber-400)_65%,transparent)] bg-[color-mix(in_srgb,var(--color-amber-400)_16%,var(--card))] text-foreground *:[:is(svg,[data-symbol])]:text-[var(--color-amber-700)] dark:*:[:is(svg,[data-symbol])]:text-[var(--color-amber-300)]",
        success:
          "border-[color-mix(in_srgb,var(--color-emerald-600)_35%,transparent)] bg-[color-mix(in_srgb,var(--color-emerald-600)_9%,var(--card))] text-foreground *:[:is(svg,[data-symbol])]:text-[var(--color-emerald-600)]",
        neutral: "border-border bg-muted text-foreground *:[:is(svg,[data-symbol])]:text-muted-foreground",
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
        "text-sm text-balance text-foreground/85 md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4",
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
