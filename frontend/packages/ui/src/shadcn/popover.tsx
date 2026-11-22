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

/** Só os extremos que tocam a outra caixa perdem o raio. A folga de 1 px cobre posições fracionárias. */
function joinedCorners(edge: "top" | "bottom", box: DOMRect, other: DOMRect) {
  if (box.right <= other.left || box.left >= other.right) return ""
  return [
    box.left >= other.left - 1 && `${edge}-left`,
    box.right <= other.right + 1 && `${edge}-right`,
  ].filter(Boolean).join(" ")
}

function FieldPanelContent({ fieldAnchor, ref, ...props }: ContentProps & { fieldAnchor: FieldAnchor }) {
  const panelRef = React.useRef<HTMLDivElement>(null)
  React.useImperativeHandle(ref, () => panelRef.current!, [])
  React.useLayoutEffect(() => {
    const field = fieldAnchor.current
    const panel = panelRef.current
    if (!field || !panel) return

    const update = () => {
      const above = panel.dataset.side === "top"
      const fieldBox = field.getBoundingClientRect()
      const panelBox = panel.getBoundingClientRect()
      const gap = above ? fieldBox.top - panelBox.bottom : panelBox.top - fieldBox.bottom
      const touching = Math.abs(gap) <= 3 // Sobreposição de 2 px com arredondamento de subpixel.
      const fieldCorners = touching ? joinedCorners(above ? "top" : "bottom", fieldBox, panelBox) : ""
      const panelCorners = touching ? joinedCorners(above ? "bottom" : "top", panelBox, fieldBox) : ""
      if (field.dataset.joinedCorners !== fieldCorners) field.dataset.joinedCorners = fieldCorners
      if (panel.dataset.joinedCorners !== panelCorners) panel.dataset.joinedCorners = panelCorners
    }
    update()
    const resize = new ResizeObserver(update)
    resize.observe(field)
    resize.observe(panel)
    // O Radix pode inverter o lado ou deslocar o painel horizontalmente para caber na janela.
    const placement = new MutationObserver(update)
    placement.observe(panel, { attributes: true, attributeFilter: ["data-side"] })
    if (panel.parentElement) placement.observe(panel.parentElement, { attributes: true, attributeFilter: ["style"] })
    document.addEventListener("scroll", update, true)
    return () => {
      resize.disconnect()
      placement.disconnect()
      document.removeEventListener("scroll", update, true)
      delete field.dataset.joinedCorners
      delete panel.dataset.joinedCorners
    }
  }, [fieldAnchor])
  return <PopoverPrimitive.Content {...props} ref={panelRef} data-field-panel="" />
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
    sideOffset: sideOffset ?? (fieldAnchor ? -2 : 4),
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
