import { Check } from "@orvya/ui/icons"
import * as React from "react"
import { cn } from "cn"
import { Checkbox as CheckboxPrimitive } from "radix-ui"

function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer group/checkbox relative flex size-5 shrink-0 items-center justify-center rounded-sm bg-transparent text-muted-foreground transition-shadow outline-none group-has-disabled/field:opacity-50 group-has-[:focus-visible]/field-label:ring-0 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:text-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        forceMount
        data-slot="checkbox-indicator"
        className="pointer-events-none flex size-3/4 items-center justify-center rounded-[2px] border border-current bg-transparent text-current transition-none group-data-[state=checked]/checkbox:border-primary-action group-data-[state=checked]/checkbox:bg-primary-action group-data-[state=checked]/checkbox:text-primary-foreground group-data-[state=indeterminate]/checkbox:border-primary-action group-data-[state=indeterminate]/checkbox:bg-primary-action group-data-[state=indeterminate]/checkbox:text-primary-foreground"
      >
        <Check strokeWidth={3} className="hidden size-full group-data-[state=checked]/checkbox:inline-flex" />
        <span className="hidden h-0.5 w-2 bg-current group-data-[state=indeterminate]/checkbox:block" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
