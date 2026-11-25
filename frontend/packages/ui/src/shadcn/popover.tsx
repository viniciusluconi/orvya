import * as React from "react"
import { cn } from "cn"
import { FloatingPanel } from "./floating-panel"
import { Popover as PopoverPrimitive } from "radix-ui"

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

type FieldAnchor = React.RefObject<HTMLElement | null>
type ContentProps = React.ComponentProps<typeof PopoverPrimitive.Content>

/** Painel aberto a partir de um campo (lista, calendário): a 4 px dele, com o raio nos quatro cantos. */
function FieldPanelContent({ fieldAnchor: _fieldAnchor, ...props }: ContentProps & { fieldAnchor: FieldAnchor }) {
  return <PopoverPrimitive.Content {...props} data-field-panel="" />
}

function PopoverContent({
  className,
  align = "center",
  sideOffset,
  fieldAnchor,
  portalContainer,
  ...props
}: ContentProps & { portalContainer?: HTMLElement | null; fieldAnchor?: FieldAnchor }) {
  const contentProps = {
    "data-slot": "popover-content",
    align,
    sideOffset: sideOffset ?? 4,
    ...props,
  }
  return (
    <PopoverPrimitive.Portal container={portalContainer}>
      <FloatingPanel className={cn("z-50 flex w-72 origin-(--radix-popover-content-transform-origin) flex-col gap-4 p-3 text-sm outline-hidden", className)}>
        {fieldAnchor
          ? <FieldPanelContent {...contentProps} fieldAnchor={fieldAnchor} />
          : <PopoverPrimitive.Content {...contentProps} />}
      </FloatingPanel>
    </PopoverPrimitive.Portal>
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

const PopoverArrow = PopoverPrimitive.Arrow

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-1 text-sm", className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <h2
      data-slot="popover-title"
      className={cn("text-sm font-normal", className)}
      {...props}
    />
  )
}

function PopoverDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverAnchor,
  PopoverArrow,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
}
