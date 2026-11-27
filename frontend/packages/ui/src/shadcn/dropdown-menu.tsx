import { CheckIcon, ChevronRightIcon } from "@orvya/ui/icons"
import * as React from "react"
import { cn } from "cn"
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui"
import { FloatingPanel } from "./floating-panel"

function DropdownMenu({
  modal = false,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" modal={modal} {...props} />
}

function DropdownMenuPortal({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return (
    <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
  )
}

function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
    />
  )
}

function DropdownMenuContent({
  className,
  align = "start",
  sideOffset = 4,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <FloatingPanel className={cn("relative z-50 w-max min-w-40 max-w-[calc(100vw-1rem)] origin-(--radix-dropdown-menu-content-transform-origin) overflow-visible data-[state=closed]:overflow-hidden", className)}>
        <DropdownMenuPrimitive.Content
          data-slot="dropdown-menu-content"
          sideOffset={sideOffset}
          align={align}
          {...props}
        >
          {/* Menus compactos do Astrea: 5 px acima e abaixo das opções, sem seta, a 4 px do botão; opções de 30 px (5 px acima e abaixo do texto), com
              texto de 14 px e 10 px de margem lateral, ícones (quando há) de 16 px e divisórias finas a 10 px das bordas, como o texto. */}
          <div className="max-h-[calc(var(--radix-dropdown-menu-content-available-height)-2px)] overflow-auto py-[5px]">
            {children}
          </div>
        </DropdownMenuPrimitive.Content>
      </FloatingPanel>
    </DropdownMenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return (
    <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "group/dropdown-menu-item relative flex min-h-[30px] cursor-pointer items-center gap-1.5 whitespace-nowrap max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere] rounded-none px-2.5 py-[5px] text-left text-sm leading-5 outline-hidden select-none focus:bg-muted focus:text-primary-text not-data-[variant=destructive]:focus:**:text-primary-text data-inset:pl-8 data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-muted data-[variant=destructive]:focus:text-destructive data-disabled:pointer-events-none data-disabled:opacity-50 [&_:is(svg,[data-symbol])]:pointer-events-none [&_:is(svg,[data-symbol])]:shrink-0 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-4 data-[variant=destructive]:*:[:is(svg,[data-symbol])]:text-destructive",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-inset={inset}
      className={cn(
        "relative flex min-h-[30px] cursor-pointer items-center gap-1.5 whitespace-nowrap max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere] rounded-none py-[5px] pr-8 pl-2.5 text-sm leading-5 outline-hidden select-none focus:bg-muted focus:text-primary-text focus:**:text-primary-text data-inset:pl-8 data-disabled:pointer-events-none data-disabled:opacity-50 [&_:is(svg,[data-symbol])]:pointer-events-none [&_:is(svg,[data-symbol])]:shrink-0 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-4",
        className
      )}
      checked={checked}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2.5 flex items-center justify-center"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-2.5!" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      data-inset={inset}
      className={cn(
        "relative flex min-h-[30px] cursor-pointer items-center gap-1.5 whitespace-nowrap max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere] rounded-none py-[5px] pr-8 pl-2.5 text-sm leading-5 outline-hidden select-none focus:bg-muted focus:text-primary-text focus:**:text-primary-text data-inset:pl-8 data-disabled:pointer-events-none data-disabled:opacity-50 [&_:is(svg,[data-symbol])]:pointer-events-none [&_:is(svg,[data-symbol])]:shrink-0 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2.5 flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-2.5!" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(
        "px-2.5 pt-1.5 pb-0.5 text-[11px] font-semibold uppercase text-foreground data-inset:pl-8",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("mx-2.5 my-1 h-px bg-divider", className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground group-focus/dropdown-menu-item:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSub({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        "flex min-h-[30px] cursor-pointer items-center gap-1.5 whitespace-nowrap max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere] rounded-none px-2.5 py-[5px] text-left text-sm leading-5 outline-hidden select-none focus:bg-muted focus:text-primary-text not-data-[variant=destructive]:focus:**:text-primary-text data-inset:pl-8 data-open:bg-muted data-open:text-primary-text [&_:is(svg,[data-symbol])]:pointer-events-none [&_:is(svg,[data-symbol])]:shrink-0 [&_:is(svg,[data-symbol]):not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto size-4 rtl:rotate-180" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

function DropdownMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <FloatingPanel className={cn("z-50 max-h-(--radix-dropdown-menu-content-available-height) w-max min-w-32 max-w-[calc(100vw-1rem)] origin-(--radix-dropdown-menu-content-transform-origin) overflow-auto overscroll-contain px-0 py-[5px]", className)}>
      <DropdownMenuPrimitive.SubContent data-slot="dropdown-menu-sub-content" {...props} />
    </FloatingPanel>
  )
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
