import {
  ModalNavigationProvider,
  useModalNavigation,
  useModalPresentation,
} from '../components/modal-navigation';
import { focusPanelOnOpen } from '../components/overlays';
import { slideIn, slideOut } from '../components/drawer-slide';
import { XIcon } from '@orvya/ui/icons';
('use client');

import * as React from 'react';
import { cn } from 'cn';
import { closeButtonClass } from '@orvya/ui/lib/utils';
import { Dialog as SheetPrimitive } from 'radix-ui';

import { Button } from '@orvya/ui/shadcn/button';

function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  const navigation = useModalNavigation(props);
  return (
    <ModalNavigationProvider value={navigation.state}>
      <SheetPrimitive.Root
        data-slot="sheet"
        {...props}
        open={navigation.state.active}
        onOpenChange={navigation.onOpenChange}
      />
    </ModalNavigationProvider>
  );
}

function SheetTrigger({ ...props }: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ children, ...props }: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  const presentation = useModalPresentation();
  if (!presentation.open || !presentation.registered) return null;
  return (
    <SheetPrimitive.Portal forceMount {...props}>
      <div data-slot="sheet-portal" className="contents">
        {children}
      </div>
    </SheetPrimitive.Portal>
  );
}

function SheetOverlay({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  const presentation = useModalPresentation();
  if (!presentation.active) return null;
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn('fixed inset-0 z-50 bg-modal-overlay/40', className)}
      {...props}
    />
  );
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

function SheetContent({
  className,
  children,
  side = 'right',
  showCloseButton = true,
  ref,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: 'top' | 'right' | 'bottom' | 'left';
  showCloseButton?: boolean;
}) {
  const presentation = useModalPresentation();
  // Gaveta da direita: entra deslizando da direita e sai de volta para ela (`drawer-slide.ts`), sobre a página sem
  // escurecer. O fundo transparente continua lá para fechar no clique fora e travar a rolagem da página.
  const right = side === 'right';
  const slideRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      assignRef(ref, node);
      if (!node || !right) return;
      slideIn(node);
      return () => {
        assignRef(ref, null);
        slideOut(node);
      };
    },
    [ref, right],
  );
  return (
    <SheetPortal>
      <SheetOverlay className={right ? 'bg-transparent' : undefined} />
      <SheetPrimitive.Content
        ref={slideRef}
        data-slot="sheet-content"
        data-side={side}
        className={cn(
          'fixed z-50 flex flex-col bg-popover bg-clip-padding text-sm text-popover-foreground shadow-none data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm',
          className,
        )}
        {...props}
        {...presentation.contentProps}
        onOpenAutoFocus={(event) => {
          if (!presentation.active) event.preventDefault();
          else (props.onOpenAutoFocus ?? focusPanelOnOpen)(event);
        }}
        style={{ ...props.style, ...presentation.contentProps.style }}
        onFocusCapture={(event) => {
          presentation.contentProps.onFocusCapture(event);
          props.onFocusCapture?.(event);
        }}
        onEscapeKeyDown={(event) => {
          if (!presentation.active) event.preventDefault();
          else props.onEscapeKeyDown?.(event);
        }}
        onPointerDownOutside={(event) => {
          if (!presentation.active) event.preventDefault();
          else props.onPointerDownOutside?.(event);
        }}
        onInteractOutside={(event) => {
          if (!presentation.active) event.preventDefault();
          else props.onInteractOutside?.(event);
        }}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close data-slot="sheet-close" asChild>
            <Button
              variant="ghost"
              className={cn(closeButtonClass, 'absolute top-[20px] right-[20px]')}
              size="icon-sm"
            >
              <XIcon className="size-[22px]!" />
              <span className="sr-only">Fechar</span>
            </Button>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="sheet-header" className={cn('flex flex-col gap-1.5 p-6', className)} {...props} />;
}

function SheetFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div data-slot="sheet-footer" className={cn('mt-auto flex flex-col gap-2 p-6', className)} {...props} />
  );
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn('text-base font-semibold text-foreground', className)}
      {...props}
    />
  );
}

function SheetDescription({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn('text-sm font-light text-muted-foreground', className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
