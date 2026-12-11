'use client';

import * as React from 'react';
import { cn } from 'cn';
import { Tooltip as TooltipPrimitive } from 'radix-ui';

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delayDuration={delayDuration} {...props} />;
}

function Tooltip({ delayDuration = 0, ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" delayDuration={delayDuration} {...props} />;
}

function TooltipTrigger({ asChild, ...props }: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  // No modo asChild, o controle mantém seu próprio slot (button, input, etc.).
  return (
    <TooltipPrimitive.Trigger
      {...(asChild ? {} : { 'data-slot': 'tooltip-trigger' })}
      asChild={asChild}
      {...props}
    />
  );
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          // Nas dicas laterais, os dois cantos do lado da seta ficam com 4 px: com os 12 px do rounded-lg, uma dica de uma linha
          // (28 px) só tinha 4 px de lateral reta, e a base de 16 px da seta ficava solta na curva.
          'data-[side=left]:rounded-r-xs data-[side=right]:rounded-l-xs',
          'z-50 inline-flex w-fit max-w-xs origin-(--radix-tooltip-content-transform-origin) items-center gap-1.5 rounded-lg bg-tooltip px-3 py-1.5 text-xs font-normal text-background has-data-[slot=kbd]:pr-1.5 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm animate-none transition-none',
          className,
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow width={16} height={8} className="z-50 fill-tooltip" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
