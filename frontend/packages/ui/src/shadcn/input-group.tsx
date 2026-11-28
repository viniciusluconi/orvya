"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

import { Button } from "@orvya/ui/shadcn/button"
import { Input } from "@orvya/ui/shadcn/input"
import { Textarea } from "@orvya/ui/shadcn/textarea"

function InputGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-field-frame=""
      data-slot="input-group"
      role="group"
      className={cn(
        "group/input-group relative flex h-(--control-h-md) w-full min-w-0 items-center rounded-control-md border border-input bg-background transition-colors outline-none in-data-[slot=combobox-content]:focus-within:ring-0 has-data-[align=block-end]:rounded-control-md has-data-[align=block-start]:rounded-control-md has-[[data-slot=input-group-control]:focus-visible]:ring-2 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/30 has-[[data-slot][aria-invalid=true]]:border-destructive has-[[data-slot][aria-invalid=true]]:ring-2 has-[[data-slot][aria-invalid=true]]:ring-destructive/20 has-[textarea]:rounded-control-md has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>textarea]:h-auto dark:bg-muted dark:has-[[data-slot][aria-invalid=true]]:ring-destructive/40 has-[>[data-align=block-end]]:[&>input]:pt-3 has-[>[data-align=block-start]]:[&>input]:pb-3 has-[>[data-align=inline-end]]:[&>input]:pr-1.5 has-[>[data-align=inline-start]]:[&>input]:pl-1.5",
        className
      )}
      {...props}
    />
  )
}

const inputGroupAddonVariants = cva(
  "flex h-auto cursor-text items-center justify-center gap-1 py-2 text-sm font-normal text-muted-foreground select-none [&_[data-slot=icon][data-symbol=search]]:size-4! group-data-[disabled=true]/input-group:opacity-50 **:data-[slot=kbd]:rounded-[calc(var(--radius-sm)-2px)] **:data-[slot=kbd]:bg-muted-foreground/10 **:data-[slot=kbd]:px-1 **:data-[slot=kbd]:text-xs [&>:is(svg,[data-symbol]):not([class*='size-'])]:size-5",
  {
    variants: {
      align: {
        "inline-start":
          "order-first pl-2 has-[>button]:ml-[-0.275rem] has-[>kbd]:ml-[-0.275rem]",
        "inline-end":
          "order-last pr-2 has-[>button]:mr-[-0.275rem] has-[>kbd]:mr-[-0.275rem]",
        "block-start":
          "order-first w-full justify-start px-2 pt-2 group-has-[>input]/input-group:pt-2 [.border-b]:pb-2",
        "block-end":
          "order-last w-full justify-start px-2 pb-2 group-has-[>input]/input-group:pb-2 [.border-t]:pt-2",
      },
    },
    defaultVariants: {
      align: "inline-start",
    },
  }
)

function InputGroupAddon({
  className,
  align = "inline-start",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof inputGroupAddonVariants>) {
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      className={cn(inputGroupAddonVariants({ align }), className)}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) {
          return
        }
        e.currentTarget.parentElement?.querySelector("input")?.focus()
      }}
      {...props}
    />
  )
}

const inputGroupButtonVariants = cva(
  "flex items-center gap-1 rounded-control-md text-sm shadow-none",
  {
    variants: {
      size: {
        xs: "h-(--control-h-sm) gap-1 rounded-[max(0px,calc(var(--radius-control-sm)-2px))] px-1.75 [&>:is(svg,[data-symbol]):not([class*='size-'])]:size-3.5",
        sm: "h-(--control-h-md) gap-1",
        // Ações dentro do campo (limpar, calendário, mostrar senha) em 18 px (--icon-sm); o ícone à esquerda, que
        // identifica o campo (a lupa), fica em 20 px (--icon-md). Em Grafite, como os demais ícones de apoio; o hover e o
        // menu aberto escurecem para Marinho.
        "icon-xs": "size-(--control-h-sm) p-0 text-muted-foreground hover:text-foreground aria-expanded:text-foreground has-[>:is(svg,[data-symbol])]:p-0 [&>:is(svg,[data-symbol]):not([class*='size-'])]:size-3.5!",
        "icon-sm": "size-(--control-h-md) p-0 text-muted-foreground hover:text-foreground aria-expanded:text-foreground has-[>:is(svg,[data-symbol])]:p-0 [&>:is(svg,[data-symbol]):not([class*='size-'])]:size-3.5!",
      },
    },
    defaultVariants: {
      size: "xs",
    },
  }
)

function InputGroupButton({
  className,
  type = "button",
  variant = "ghost",
  size = "xs",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size"> &
  VariantProps<typeof inputGroupButtonVariants>) {
  return (
    <Button
      type={type}
      size={size}
      variant={variant}
      className={cn(inputGroupButtonVariants({ size }), className)}
      {...props}
    />
  )
}

function InputGroupText({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "flex items-center gap-2 text-sm text-muted-foreground [&_:is(svg,[data-symbol])]:pointer-events-none [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-3.5",
        className
      )}
      {...props}
    />
  )
}

function InputGroupInput({
  className,
  ...props
}: React.ComponentProps<"input">) {
  return (
    <Input
      data-field-frame={undefined}
      data-slot="input-group-control"
      className={cn(
        "h-full flex-1 rounded-[inherit] border-0 bg-transparent shadow-none ring-0 focus-visible:ring-0 aria-invalid:ring-0 group-has-[[data-align=inline-start]]/input-group:rounded-l-none group-has-[[data-align=inline-end]]/input-group:rounded-r-none dark:bg-transparent",
        className
      )}
      {...props}
    />
  )
}

function InputGroupTextarea({
  className,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <Textarea
      data-field-frame={undefined}
      data-slot="input-group-control"
      className={cn(
        "flex-1 resize-none rounded-none border-0 bg-transparent py-2 shadow-none ring-0 focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent",
        className
      )}
      {...props}
    />
  )
}

export {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupText,
  InputGroupInput,
  InputGroupTextarea,
}
