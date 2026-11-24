import type { ComponentProps } from "react"
import { DropdownMenu, Popover, Slot } from "radix-ui"
import { cn } from "cn"

/** Aplica a moldura ao próprio painel, preservando o elemento que controla foco e posicionamento. */
export function FloatingPanel({ className, ...props }: ComponentProps<typeof Slot.Root>) {
  return <Slot.Root {...props} className={cn("rounded-control-md border border-divider bg-popover text-popover-foreground shadow-(--shadow-floating) motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0", className)} />
}

export function FloatingPanelArrow({ as: Arrow }: { as: typeof DropdownMenu.Arrow | typeof Popover.Arrow }) {
  return (
    <Arrow asChild width={20} height={10}>
      <svg data-slot="floating-panel-arrow" aria-hidden="true" viewBox="0 0 20 10" className="pointer-events-none overflow-visible">
        {/* O preenchimento invade a base em 1 px para cobrir a borda sob a seta. */}
        <path className="fill-popover" d="M0 -1 H20 V0.5 L10 10 L0 0.5 Z" />
        <path className="fill-none stroke-divider" d="M0 0.5 L10 10 L20 0.5" strokeLinejoin="round" />
      </svg>
    </Arrow>
  )
}
