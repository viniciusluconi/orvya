'use client';

import * as React from 'react';
import { cn } from 'cn';
import { HoverCard as HoverCardPrimitive } from 'radix-ui';

import { FloatingPanel } from './floating-panel';

/** Cartão que abre ao passar o mouse (prévia de anexo, citação): o painel flutuante de sempre, sem seta. */
function HoverCard({ ...props }: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  return <HoverCardPrimitive.Root data-slot="hover-card" {...props} />;
}

function HoverCardTrigger({ ...props }: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  return <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />;
}

function HoverCardContent({
  className,
  align = 'center',
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content>) {
  return (
    <HoverCardPrimitive.Portal data-slot="hover-card-portal">
      <FloatingPanel
        className={cn(
          'z-50 w-72 origin-(--radix-hover-card-content-transform-origin) p-2.5 text-xs/relaxed outline-hidden',
          className,
        )}
      >
        <HoverCardPrimitive.Content
          data-slot="hover-card-content"
          align={align}
          sideOffset={sideOffset}
          {...props}
        />
      </FloatingPanel>
    </HoverCardPrimitive.Portal>
  );
}

export { HoverCard, HoverCardTrigger, HoverCardContent };
